"use strict";
// Grok's to-do list. Bella writes every word; Rachel approves on Today; Grok does the outside-world part.
//
// Kinds: email (from Rachel's Anura Outlook), text (iMessage/SMS from her Mac), schedule (calendar + invite).
// Flow: Bella creates a task "awaiting" -> Rachel taps Approve on Today -> "pending" -> Grok claims it
// (every 5 min) -> does it -> reports done/failed. Grok also posts screen notes (CoRecruit) and resumes.
//
// Grok (x-anura-key): POST /api/agent/claim, POST /api/agent/tasks/:id/done,
//   GET /api/agent/jobs, POST /api/agent/job-news {jobId, kind, text, who, from} (what a client or teammate said about a job)
//   POST /api/agent/screen-note, POST /api/agent/resume, GET /api/agent/updates
// Rachel: GET /api/agent/awaiting, POST /api/agent/tasks/:id/approve {body?}, POST /api/agent/tasks/:id/cancel

module.exports = function registerAgentQueue(app, deps) {
  const db = deps.db;
  let ready = null;
  function ensure() {
    if (!ready) ready = (async function () {
      await db.query(`CREATE TABLE IF NOT EXISTS agent_tasks (
        id SERIAL PRIMARY KEY, kind TEXT NOT NULL, name TEXT, chat_id TEXT, job_id INTEGER,
        to_addr TEXT, subject TEXT, body TEXT, when_hint TEXT, status TEXT NOT NULL DEFAULT 'awaiting',
        result TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), approved_at TIMESTAMPTZ, claimed_at TIMESTAMPTZ, done_at TIMESTAMPTZ)`);
      await db.query(`CREATE TABLE IF NOT EXISTS candidate_notes (
        id SERIAL PRIMARY KEY, kind TEXT NOT NULL, name TEXT, email TEXT, phone TEXT, job_id INTEGER,
        text TEXT, url TEXT, source TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.query(`CREATE TABLE IF NOT EXISTS job_news (
        id SERIAL PRIMARY KEY, job_id INTEGER NOT NULL, kind TEXT NOT NULL, who TEXT, text TEXT NOT NULL, heard_in TEXT,
        status TEXT NOT NULL DEFAULT 'new', created_at TIMESTAMPTZ DEFAULT NOW(), decided_at TIMESTAMPTZ)`);
    })().catch(function (e) { ready = null; throw e; });
    return ready;
  }

  /** Bella calls this. Returns the task id. Never duplicates an open task of the same kind for the same person. */
  async function create(t) {
    await ensure();
    const dup = await db.getOne("SELECT id FROM agent_tasks WHERE kind=$1 AND COALESCE(to_addr,'')=COALESCE($2,'') AND status IN ('awaiting','pending','claimed')", [t.kind, t.to || null]);
    if (dup) return dup.id;
    const r = await db.getOne("INSERT INTO agent_tasks (kind,name,chat_id,job_id,to_addr,subject,body,when_hint) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [t.kind, t.name || null, t.chatId || null, t.jobId || null, t.to || null, t.subject || null, t.body || null, t.when || null]);
    return r.id;
  }
  module.exports.create = create;

  const ok = function (res, p) { p.then(function (v) { res.json(v); }).catch(function (e) { res.status(500).json({ error: e.message }); }); };

  app.get("/api/agent/awaiting", function (req, res) {
    ok(res, ensure().then(function () { return db.getAll("SELECT * FROM agent_tasks WHERE status='awaiting' ORDER BY id"); }).then(function (rows) { return { tasks: rows }; }));
  });
  app.post("/api/agent/tasks/:id/approve", function (req, res) {
    const body = req.body && req.body.body;
    ok(res, ensure().then(function () {
      return db.getOne("UPDATE agent_tasks SET status='pending', approved_at=NOW(), body=COALESCE($2, body) WHERE id=$1 AND status='awaiting' RETURNING id", [Number(req.params.id), body ? String(body).slice(0, 4000) : null]);
    }).then(function (r) { return { ok: !!r }; }));
  });
  app.post("/api/agent/tasks/:id/cancel", function (req, res) {
    ok(res, ensure().then(function () { return db.getOne("UPDATE agent_tasks SET status='cancelled' WHERE id=$1 AND status IN ('awaiting','pending') RETURNING kind, chat_id", [Number(req.params.id)]); })
      .then(function (t) { return t ? emailed(t, null) : null; }).then(function () { return { ok: true }; }));
  });
  /** An email written in place of a LinkedIn message (message-sender.js): the job list hears how it went. sent: true, false, or null = Rachel said don't send. */
  function emailed(t, sent, result) {
    const m = t.kind === "email" && /^sourcing:(\d+)$/.exec(t.chat_id || ""); if (!m) return null;
    if (sent) return db.query("UPDATE sourcing_candidates SET msg_status='sent', msg_channel='email', msg_note='Sent by email', msg_sent_at=NOW(), stage=CASE WHEN stage='identified' THEN 'reached_out' ELSE stage END, updated_at=NOW() WHERE id=$1 AND msg_status='failed'", [Number(m[1])]);
    return db.query("UPDATE sourcing_candidates SET msg_note=$2, updated_at=NOW() WHERE id=$1 AND msg_status='failed'", [Number(m[1]), sent === null ? "No LinkedIn link on file. Open their record to call or email." : "No LinkedIn link on file, and the email didn't send" + (result ? ": " + String(result).slice(0, 120) : "") + "."]);
  }

  // Grok: take up to N approved tasks. Claimed tasks unfinished after 30 min go back in the pile.
  app.post("/api/agent/claim", function (req, res) {
    const n = Math.min(20, Number(req.body && req.body.limit) || 10);
    ok(res, ensure().then(async function () {
      await db.query("UPDATE agent_tasks SET status='pending', claimed_at=NULL WHERE status='claimed' AND claimed_at < NOW() - INTERVAL '30 minutes'");
      const rows = await db.getAll("UPDATE agent_tasks SET status='claimed', claimed_at=NOW() WHERE id IN (SELECT id FROM agent_tasks WHERE status='pending' AND kind <> 'nudge' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id, kind, name, to_addr AS to, subject, body, when_hint AS \"when\", job_id AS \"jobId\"", [n]);
      // Never reach out to a DNU: an email, text or invite to one is taken back, not handed to Grok. Can't check = not handed over.
      const dnc = require("./do-not-contact"), go = [];
      for (const t of rows) {
        if (!/^(email|text|schedule)$/.test(t.kind)) { go.push(t); continue; }
        let hit = null, failed = false;
        try { hit = await dnc.check(db, { name: t.name }); } catch (e) { failed = true; }
        if (failed) await db.query("UPDATE agent_tasks SET status='pending', claimed_at=NULL WHERE id=$1", [t.id]);
        else if (hit) await db.query("UPDATE agent_tasks SET status='cancelled', result=$2, done_at=NOW() WHERE id=$1", [t.id, dnc.why(hit, t.name)]);
        else go.push(t);
      }
      rows.length = 0; rows.push.apply(rows, go);
      return { tasks: rows, rules: "Send body exactly as written. Email: from rachel@anuraconnect.com, send without asking (Rachel approved it on her dashboard). Text: send as written. Schedule: put it on the calendar named in body and email the invite. Then POST /api/agent/tasks/:id/done {ok, result}." };
    }));
  });
  app.post("/api/agent/tasks/:id/done", function (req, res) {
    const b = req.body || {};
    ok(res, ensure().then(function () {
      return db.getOne("UPDATE agent_tasks SET status=$2, result=$3, done_at=NOW() WHERE id=$1 AND status='claimed' RETURNING kind, chat_id", [Number(req.params.id), b.ok === false ? "failed" : "done", String(b.result || "").slice(0, 1000)]);
    }).then(function (t) { return t ? emailed(t, b.ok !== false, b.result) : null; }).then(function () { return { ok: true }; }));
  });

  function note(kind) {
    return function (req, res) {
      const b = req.body || {};
      if (!b.name && !b.email) return res.status(400).json({ error: "name or email required" });
      ok(res, ensure().then(function () {
        return db.getOne("INSERT INTO candidate_notes (kind,name,email,phone,job_id,text,url,source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
          [kind, b.name || null, b.email || null, b.phone || null, Number(b.jobId) || null, String(b.summary || b.text || "").slice(0, 8000), b.url || b.fileUrl || null, req.agent || "dashboard"]);
      }).then(function (r) { return { id: r.id }; }));
    };
  }
  app.post("/api/agent/screen-note", note("screen"));
  app.post("/api/agent/resume", note("resume"));
  app.get("/api/agent/notes", function (req, res) {
    ok(res, ensure().then(function () { return db.getAll("SELECT * FROM candidate_notes WHERE created_at > NOW() - INTERVAL '7 days' ORDER BY id DESC LIMIT 30"); }).then(function (rows) { return { notes: rows }; }));
  });

  // What Grok hears about a job (a rejection, a new must-have). It waits on Today; only Rachel's tap changes who Bella looks for.
  const KINDS = ["requirement", "rejection", "update"];
  app.get("/api/agent/jobs", function (req, res) {
    ok(res, db.getAll("SELECT j.id, j.title, j.client_name AS client FROM jobs j WHERE " + require("./auto-start").OPEN + " ORDER BY j.type, j.date_added DESC LIMIT 60").then(function (rows) { return { jobs: rows }; }));
  });
  app.post("/api/agent/job-news", function (req, res) {
    const b = req.body || {}, jobId = Number(b.jobId), text = String(b.text || "").trim().slice(0, 1000);
    if (!jobId || !text) return res.status(400).json({ error: "jobId and text required. GET /api/agent/jobs lists the open jobs." });
    if (KINDS.indexOf(b.kind) < 0) return res.status(400).json({ error: "kind must be requirement, rejection or update" });
    ok(res, ensure().then(async function () {
      if (!(await db.getOne("SELECT 1 FROM jobs WHERE id=$1", [jobId]))) throw new Error("No job #" + jobId);
      const had = await db.getOne("SELECT id FROM job_news WHERE job_id=$1 AND LOWER(text)=LOWER($2) AND created_at > NOW() - INTERVAL '14 days'", [jobId, text]);
      if (had) return { id: had.id, existing: true };
      return { id: (await db.getOne("INSERT INTO job_news (job_id,kind,who,text,heard_in) VALUES ($1,$2,$3,$4,$5) RETURNING id", [jobId, b.kind, String(b.who || "").slice(0, 120) || null, text, String(b.from || "").slice(0, 120) || null])).id };
    }));
  });
  app.get("/api/agent/job-news", function (req, res) {
    ok(res, ensure().then(function () { return db.getAll("SELECT n.*, j.title, j.client_name FROM job_news n LEFT JOIN jobs j ON j.id=n.job_id WHERE n.status='new' AND n.created_at > NOW() - INTERVAL '21 days' ORDER BY n.id DESC LIMIT 20"); }).then(function (rows) { return { news: rows }; }));
  });
  app.post("/api/agent/job-news/:id/:what(used|ignored)", function (req, res) {
    ok(res, ensure().then(function () { return db.query("UPDATE job_news SET status=$2, decided_at=NOW() WHERE id=$1 AND status='new'", [Number(req.params.id), req.params.what]); }).then(function (r) { return { ok: r.rowCount > 0 }; }));
  });

  // Grok relays this to Rachel: what happened since yesterday.
  app.get("/api/agent/updates", function (req, res) {
    ok(res, ensure().then(async function () {
      const q = function (sql) { return db.getOne(sql).catch(function () { return {}; }); };
      return {
        repliesWaitingOnRachel: (await q("SELECT COUNT(*)::int n FROM reply_desk_threads WHERE column_key='needs_you'")).n || 0,
        tasksAwaitingApproval: (await q("SELECT COUNT(*)::int n FROM agent_tasks WHERE status='awaiting'")).n || 0,
        doneLast24h: (await q("SELECT COUNT(*)::int n FROM agent_tasks WHERE status='done' AND done_at > NOW() - INTERVAL '24 hours'")).n || 0,
        newScreenNotes: (await q("SELECT COUNT(*)::int n FROM candidate_notes WHERE kind='screen' AND created_at > NOW() - INTERVAL '24 hours'")).n || 0,
        listsToReview: await db.getAll("SELECT sc.job_id, j.title, COUNT(*)::int n FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id=sc.job_id WHERE COALESCE(sc.review_status,'pending')='pending' AND sc.created_at > NOW() - INTERVAL '14 days' GROUP BY 1,2 HAVING COUNT(*) > 0 ORDER BY 3 DESC LIMIT 5").catch(function () { return []; }),
      };
    }));
  });
};
