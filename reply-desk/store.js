"use strict";
// Reply Desk storage in the Neon database the dashboard already uses.
// One row per LinkedIn conversation; every message kept so nothing said is lost.

const classify = require("./classify");

async function ensureSchema(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS reply_desk_threads (
      id SERIAL PRIMARY KEY,
      source TEXT NOT NULL,                 -- 'recruiter' | 'linkedin'
      thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      candidate_id INTEGER,
      contact_id INTEGER,
      relationship TEXT NOT NULL DEFAULT 'unknown',
      job_id INTEGER,
      last_sender TEXT,
      last_at TIMESTAMPTZ,
      last_text TEXT,
      column_key TEXT,
      reason TEXT,
      closed BOOLEAN NOT NULL DEFAULT false,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source, thread_id)
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS reply_desk_messages (
      id SERIAL PRIMARY KEY,
      thread_pk INTEGER NOT NULL REFERENCES reply_desk_threads(id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      sent_at TIMESTAMPTZ,
      when_raw TEXT,
      text TEXT NOT NULL,
      UNIQUE (thread_pk, sender, when_raw, text)
    )`);
  await db.query(`CREATE TABLE IF NOT EXISTS reply_desk_looks (id INTEGER PRIMARY KEY DEFAULT 1, looked_at TIMESTAMPTZ NOT NULL)`);
  await db.query(`CREATE TABLE IF NOT EXISTS reply_desk_seen (chat_id TEXT PRIMARY KEY, stamp TEXT NOT NULL)`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_reply_desk_column ON reply_desk_threads(column_key, last_at DESC)`);
}

/** Find the person in the Bullhorn mirror by name: candidate first, then client contact. */
async function matchPerson(db, nameKey) {
  const parts = nameKey.split(" ");
  if (parts.length < 2) return {};
  const first = parts[0], last = parts[parts.length - 1], firstFull = parts.slice(0, -1).join(" ");
  // "Mary Elizabeth Hernandez" may be stored as first "Mary Elizabeth" or first "Mary".
  const nameMatch = `lower(last_name) = $2 AND (lower(first_name) = $1 OR lower(first_name) = $3 OR lower(first_name) LIKE $1 || ' %')`;
  const cand = await db.query(
    `SELECT id FROM candidates WHERE ${nameMatch} ORDER BY date_last_modified DESC NULLS LAST LIMIT 2`,
    [first, last, firstFull]);
  if (cand.rows.length === 1) return { candidateId: cand.rows[0].id };
  if (cand.rows.length > 1) return { candidateId: cand.rows[0].id, ambiguous: true };
  const con = await db.query(
    `SELECT id FROM client_contacts WHERE ${nameMatch} LIMIT 1`, [first, last, firstFull]);
  if (con.rows.length) return { contactId: con.rows[0].id };
  try {
    const lead = await db.query(`SELECT id FROM leads WHERE ${nameMatch} LIMIT 1`, [first, last, firstFull]);
    if (lead.rows.length) return { leadId: lead.rows[0].id };
  } catch (e) { /* leads table may not exist in every copy */ }
  return {};
}

/**
 * Save what the inbox reader saw. `t` = { source, threadId, name, messages:[{sender, when, whenRaw, text}] }
 * Returns the saved row's column, or null when it is a sales thread the desk ignores.
 */
async function upsertThread(db, t, opts) {
  const ownerName = opts.ownerName;
  const nameKey = classify.normalizeName(t.name);
  const match = await matchPerson(db, nameKey);
  const rel = opts.recruiting ? "candidate" : classify.relationship(match);
  const msgs = (t.messages || []).filter(function (m) { return m.text; });
  const last = msgs[msgs.length - 1] || {};
  const existing = await db.query(`SELECT id, closed, last_text FROM reply_desk_threads WHERE source=$1 AND thread_id=$2`, [t.source, t.threadId]);
  // Closed means "done for now": when they write again, it comes back. (Same last message seen twice isn't writing again.)
  const was = existing.rows[0], theirs = !!last.sender && last.sender.indexOf(ownerName) !== 0;
  const closed = !!(was && was.closed) && !(theirs && !opts.stayClosed && (last.text || "").slice(0, 500) !== (was.last_text || ""));
  const facts = { relationship: rel, messages: msgs, lastSender: last.sender, ownerName: ownerName, closed: closed, autoReplyOn: !!opts.autoReplyOn };
  const column = classify.columnFor(facts);
  if (column === null) {
    // Not a candidate exchange: keep nothing, and drop it if an earlier rule had stored it.
    await db.query(`DELETE FROM reply_desk_threads WHERE source=$1 AND thread_id=$2`, [t.source, t.threadId]);
    return null;
  }
  const reason = column === "needs_you" ? classify.needsYouReason(facts) + (match.ambiguous ? " (two Bullhorn records share this name)" : "") : null;

  const row = await db.query(`
    INSERT INTO reply_desk_threads (source, thread_id, name, name_key, candidate_id, contact_id, relationship,
      last_sender, last_at, last_text, column_key, reason, closed, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
    ON CONFLICT (source, thread_id) DO UPDATE SET
      name=EXCLUDED.name, name_key=EXCLUDED.name_key, candidate_id=EXCLUDED.candidate_id, contact_id=EXCLUDED.contact_id,
      relationship=EXCLUDED.relationship, last_sender=EXCLUDED.last_sender, last_at=EXCLUDED.last_at,
      last_text=EXCLUDED.last_text, column_key=EXCLUDED.column_key, reason=EXCLUDED.reason, closed=$13, updated_at=NOW()
    RETURNING id`,
    [t.source, t.threadId, t.name, nameKey, match.candidateId || null, match.contactId || null, rel,
      last.sender || null, last.when || null, (last.text || "").slice(0, 500), column, reason, closed]);
  const pk = row.rows[0].id;
  for (const m of msgs) await addMessage(db, pk, m);
  return column;
}

/** Keep one message once, however many times we see it: same words from the same side within 10 minutes is the same message. */
async function addMessage(db, pk, m) {
  await db.query(
    `INSERT INTO reply_desk_messages (thread_pk, sender, sent_at, when_raw, text)
     SELECT $1::int, $2::text, $3::timestamptz, $4::text, $5::text WHERE NOT EXISTS (SELECT 1 FROM reply_desk_messages
       WHERE thread_pk=$1::int AND sender=$2::text AND TRIM(text)=TRIM($5::text) AND (sent_at IS NULL OR $3::timestamptz IS NULL OR ABS(EXTRACT(EPOCH FROM sent_at - $3::timestamptz)) < 600))
     ON CONFLICT DO NOTHING`, [pk, m.sender || "", m.when || null, m.whenRaw || null, m.text]);
}
/** What Rachel (or Bella for her) just sent, or wrote in LinkedIn herself. */
async function addOurs(db, threadId, ownerName, text, when) {
  const t = String(text || "").trim() && await db.query(`SELECT id FROM reply_desk_threads WHERE thread_id=$1`, [threadId]);
  for (const r of (t && t.rows) || []) await addMessage(db, r.id, { sender: ownerName, when: when || new Date().toISOString(), text: String(text).trim() });
}

async function listBoard(db) {
  const r = await db.query(`
    SELECT id, source, thread_id, name, candidate_id, relationship, job_id, last_sender, last_at, last_text, column_key, reason, updated_at
    FROM reply_desk_threads WHERE column_key IS NOT NULL
    ORDER BY (column_key = 'needs_you') DESC, last_at DESC NULLS LAST LIMIT 300`);
  const board = {};
  classify.COLUMNS.forEach(function (c) { board[c] = []; });
  r.rows.forEach(function (row) { (board[row.column_key] || (board[row.column_key] = [])).push(row); });
  return board;
}

async function setClosed(db, id, closed, ownerName) {
  // Reopening puts it back where it belongs: on Rachel if they spoke last, otherwise waiting on them.
  await db.query(`UPDATE reply_desk_threads SET closed=$2,
      column_key = CASE WHEN $2::boolean THEN 'closed'
                        WHEN last_sender IS NOT NULL AND last_sender NOT LIKE $3 || '%' THEN 'needs_you'
                        ELSE 'waiting' END,
      reason = CASE WHEN $2::boolean THEN reason
                    WHEN last_sender IS NOT NULL AND last_sender NOT LIKE $3 || '%' THEN 'Reopened'
                    ELSE NULL END,
      updated_at=NOW() WHERE id=$1`, [id, !!closed, ownerName || ""]);
}

async function lastChecked(db) {
  // When we last looked at LinkedIn, not when a conversation last changed.
  const r = await db.query(`SELECT MAX(looked_at) AS t FROM reply_desk_looks`);
  return r.rows[0] && r.rows[0].t;
}

async function threadMessages(db, id) {
  const r = await db.query(`SELECT sender, sent_at, when_raw, text FROM reply_desk_messages WHERE thread_pk=$1 ORDER BY sent_at NULLS FIRST, id`, [id]);
  return r.rows;
}

/** Everything we hold of one conversation, oldest first, by LinkedIn's id for it. Costs no LinkedIn read. */
async function transcript(db, threadId) {
  const r = await db.query(`SELECT m.sender, m.sent_at, m.text FROM reply_desk_messages m JOIN reply_desk_threads t ON t.id = m.thread_pk WHERE t.thread_id=$1 ORDER BY m.sent_at NULLS FIRST, m.id`, [threadId]);
  return r.rows;
}

module.exports = { transcript, ensureSchema, addOurs, upsertThread, listBoard, setClosed, threadMessages, matchPerson, lastChecked };
