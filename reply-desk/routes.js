"use strict";
// Reply Desk API.
//   GET  /api/reply-desk               board: four columns
//   GET  /api/reply-desk/:id           one conversation, every message
//   POST /api/reply-desk/:id/close     move to Closed (body {closed:false} reopens)
//   POST /api/reply-desk/ingest        what the inbox reader saw (signed-in user, or X-Reply-Desk-Key)
//
// Nothing here sends a message. Sending is step 3 and stays off until Rachel's reviewer signs off.

const store = require("./store");
const reader = require("./inbox-reader");
const classify = require("./classify");
const pull = require("./pull");
const who = require("./who");

const OWNER_NAME = process.env.REPLY_DESK_OWNER || "Rachel Neill";
const AUTO_REPLY_ON = process.env.REPLY_DESK_AUTO_REPLY === "on"; // step 3; off until approved

module.exports = function registerReplyDesk(app, deps) {
  const db = deps.db;
  let schemaReady = null;
  function ready() {
    if (!db.ready) return Promise.reject(new Error("Database not enabled"));
    if (!schemaReady) schemaReady = store.ensureSchema(db).catch(function (e) { schemaReady = null; throw e; });
    return schemaReady;
  }

  app.get("/api/reply-desk", async function (req, res) {
    try {
      await ready();
      // Grok is asking on Rachel's behalf: look at LinkedIn first, so "does anyone need anything" is about now.
      // The dashboard doesn't wait; it shows what we have and the next refresh has the rest.
      if (pull.current) { const look = pull.current.run().catch(function () {}); if (req.agent) await Promise.race([look, new Promise(function (r) { setTimeout(r, 25000); })]); }
      const board = await store.listBoard(db), open = (board.needs_you || []).concat(board.handling || [], board.waiting || []);
      const people = await who.forThreads(db, open).catch(function (e) { console.error("[Reply Desk] who: " + e.message); return new Map(); });
      open.forEach(function (t) { t.person = people.get(t.id) || null; });
      res.json({ columns: classify.COLUMNS, labels: classify.COLUMN_LABELS, board: board,
        autoReplyOn: AUTO_REPLY_ON, since: reader.REPLY_DESK_START, lastChecked: await store.lastChecked(db), problem: [(pull.current && pull.current.problem()) || "", require("../unipile").limitsText()].filter(Boolean).join(". ") });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/reply-desk/:id(\\d+)", async function (req, res) {
    try { await ready(); res.json({ messages: await store.threadMessages(db, Number(req.params.id)) }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/reply-desk/:id(\\d+)/close", async function (req, res) {
    try { await ready(); await store.setClosed(db, Number(req.params.id), req.body && req.body.closed !== false, OWNER_NAME); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/reply-desk/ingest", async function (req, res) {
    try {
      await ready();
      const threads = (req.body && req.body.threads) || [];
      const since = new Date(reader.REPLY_DESK_START);
      const counts = { saved: 0, skippedOld: 0, notCandidate: 0 };
      for (const t of threads) {
        if (!t || !t.source || !t.threadId || !t.name) continue;
        const msgs = (t.messages || []).map(function (m) {
          const when = m.when ? new Date(m.when) : reader.parseLinkedInTime(m.whenRaw);
          return { sender: m.sender, whenRaw: m.whenRaw, text: m.text, when: when ? when.toISOString() : null };
        });
        const last = msgs[msgs.length - 1];
        if (last && last.when && new Date(last.when) < since) { counts.skippedOld++; continue; }
        const col = await store.upsertThread(db, { source: t.source, threadId: t.threadId, name: t.name, messages: msgs },
          { ownerName: OWNER_NAME, autoReplyOn: AUTO_REPLY_ON });
        if (col === null) counts.notCandidate++; else counts.saved++;
      }
      res.json(counts);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
};

/** Lets the scheduled inbox reader post without a browser login. Off unless REPLY_DESK_KEY is set. */
module.exports.isIngestRequest = function (req, crypto) {
  const key = process.env.REPLY_DESK_KEY;
  if (!key || req.method !== "POST" || req.path !== "/api/reply-desk/ingest") return false;
  const got = Buffer.from(String(req.get("x-reply-desk-key") || ""));
  const want = Buffer.from(key);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};
