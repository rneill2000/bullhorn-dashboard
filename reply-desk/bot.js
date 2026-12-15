"use strict";
// Bella's reply bot: real-time back and forth on LinkedIn through Unipile.
//
//   POST /api/unipile/webhook?key=...   Unipile "message_received" event (public path, key-checked)
//   GET  /api/reply-bot/status          mode, connection, recent actions (signed in)
//
// Flow: a candidate writes -> Unipile calls the webhook within seconds -> we pull the whole
// thread, the job they were contacted about and the playbook rules -> Claude drafts the next
// message and says whether it is routine -> hard guards in code check it -> routine replies are
// sent after a human-paced pause; everything else goes to Rachel (Reply Desk + email/text) with
// the draft attached.
//
// Modes (REPLY_BOT_MODE): "off" (ignore), "draft" (never send; escalate everything with a
// draft; default), "auto" (send routine replies). Flip to auto only after a day of drafts.

const store = require("./store");
const clientMatch = require("../client-match");

const MODE = function () { return (process.env.REPLY_BOT_MODE || "draft").toLowerCase(); };
const OWNER_NAME = process.env.REPLY_DESK_OWNER || "Rachel Neill";
const CALENDLY = "https://calendly.com/d/cxjx-97d-gjq/anura-connect-intro-call";
const MAX_BOT_TURNS = 4;           // bot messages in a row before Rachel must step in
const MIN_DELAY_MS = 45 * 1000;    // human-paced: 45s-150s before replying
const MAX_DELAY_MS = 150 * 1000;

// Things only Rachel answers. Checked against the candidate's message AND the draft.
const HARD_STOPS = [
  { re: /\$\s?\d|\b\d{2,3}\s?(\/|per\s)(hr|hour)\b|\b(rate|pay|salary|compensation|bill rate|w-?2|1099|c2c|corp[- ]to[- ]corp|benefits|per diem|split)\b/i, why: "pay or rate" },
  { re: /\b(interview|submit(ted)?|submission|offer|start date|contract (length|extension)|background check|onboard)/i, why: "submittal, interview or offer stage" },
  { re: /\b(stop|unsubscribe|remove me|do not contact|don'?t contact|not interested in hearing)\b/i, why: "asked us to stop" },
  { re: /\b(lawyer|attorney|complain|report you|harass)/i, why: "complaint" },
  { re: /\b(non-?compete|noncompete)\b/i, why: "non-compete question" },
];

function guard(candidateText, draft, clients) {
  const reasons = [];
  for (const h of HARD_STOPS) {
    if (h.re.test(candidateText || "") || h.re.test(draft || "")) reasons.push(h.why);
  }
  const hay = " " + clientMatch.core(candidateText || "") + " ";
  for (const c of clients || []) {
    const name = typeof c === "string" ? c : c && c.name;
    const cc = clientMatch.core(name);
    if (!cc || cc.replace(/\s/g, "").length < 4) continue; // "UW", "MU" etc. would hit everything
    if (hay.indexOf(" " + cc + " ") >= 0) { reasons.push("mentions a current client (" + name + ")"); break; }
  }
  if (/if the timing works/i.test(draft || "")) reasons.push("banned phrase in draft");
  return { ok: reasons.length === 0, reasons: Array.from(new Set(reasons)) };
}

/** How many of our messages in a row at the end of the thread were sent by the bot. */
function botStreak(messages) {
  let n = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m.fromUs) continue;
    if (m.byBot) n++; else break;
  }
  return n;
}

/** Final call: send or hand to Rachel. Pure so it can be tested. */
function decide(opts) {
  const ai = opts.ai || {};
  const why = [];
  if (opts.mode !== "auto") why.push("draft mode");
  if (!ai.reply || !String(ai.reply).trim()) why.push("no draft");
  if (ai.action !== "send") why.push(ai.why ? "Bella: " + ai.why : "Bella flagged it for you");
  if (ai.qualified) why.push("looks qualified: your screen");
  const g = guard(opts.candidateText, ai.reply, opts.clients);
  why.push.apply(why, g.reasons);
  if (botStreak(opts.messages || []) >= MAX_BOT_TURNS) why.push(MAX_BOT_TURNS + " bot replies in a row");
  const last = (opts.messages || [])[(opts.messages || []).length - 1];
  if (last && last.fromUs) why.push("we already sent the last message");
  return { send: why.length === 0, why: why };
}

function systemPrompt() {
  return [
    "You are Bella, a senior Epic recruiter at Anura Connect, a boutique Epic consulting firm in Madison, WI (Epic's backyard). You write as " + OWNER_NAME + " (President) in her LinkedIn inbox.",
    "Voice: short, warm, direct, plain. 1-4 sentences. No emojis, no exclamation stacks, no corporate filler, no em dashes. Never 'if the timing works for you'. Sign nothing.",
    "Goal of every reply: keep the conversation moving one step. Steps: (1) they reply -> thank them, answer their question from the job facts only, and ask ONE screening question (current/most recent Epic app and certs, last hands-on build, availability date, remote/onsite, W2 preferred). (2) They seem a fit -> ask for an updated resume and the best cell number to reach them. (3) They are not available or not a fit -> ask if anyone in their Epic network comes to mind (we pay a referral bonus; never say the amount) and, if they are a strong analyst, offer the intro-call link " + CALENDLY + " for future roles. (4) They say no thanks -> gracious one-line close plus the referral ask.",
    "Never: discuss pay, rates or splits (say Rachel will cover details on a quick call); confirm a client name unless the job facts include it and the candidate already knows it; promise an interview or submittal; invent job facts; ask outright 'are you interested in this role'.",
    "Return ONLY JSON: {\"action\":\"send\"|\"escalate\",\"reply\":\"...\",\"category\":\"answer_question|screen|resume_ask|referral_ask|calendly|close|other\",\"qualified\":true|false,\"why\":\"one short line\"}.",
    "Use action=escalate when: they look like a real fit (also set qualified=true), they ask about pay/rate/contract terms/interviews, they mention a current employer that may be a client, they are upset, the message is not about recruiting, or you are not sure. Still write the best draft for Rachel.",
  ].join("\n");
}

function userPrompt(ctx) {
  const lines = [];
  lines.push("CANDIDATE: " + (ctx.name || "unknown") + (ctx.headline ? " - " + ctx.headline : ""));
  if (ctx.job) {
    lines.push("JOB THEY WERE CONTACTED ABOUT: #" + ctx.job.id + " " + (ctx.job.title || ""));
    if (ctx.job.facts) lines.push("JOB FACTS (only source of truth; ignore rate/duration fields):\n" + String(ctx.job.facts).slice(0, 3500));
  } else {
    lines.push("JOB: not matched. Keep it general (Epic consulting roles) and screen.");
  }
  if (ctx.notes) lines.push("WHAT WE KNOW ABOUT THEM:\n" + ctx.notes);
  lines.push("THREAD (oldest first):");
  for (const m of ctx.messages.slice(-14)) lines.push((m.fromUs ? "US: " : "THEM: ") + String(m.text || "").slice(0, 1500));
  lines.push("Write our next message.");
  return lines.join("\n");
}

async function askClaude(ctx) {
  if (!process.env.ANTHROPIC_API_KEY) return { action: "escalate", reply: "", why: "no AI key on server" };
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.REPLY_BOT_MODEL || "claude-sonnet-5-5", max_tokens: 600, system: systemPrompt(),
      messages: [{ role: "user", content: userPrompt(ctx) }] }),
  });
  if (!resp.ok) return { action: "escalate", reply: "", why: "AI error " + resp.status };
  const j = await resp.json();
  const text = (j.content || []).map(function (c) { return c.text || ""; }).join("");
  const m = text.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch (e) { return { action: "escalate", reply: text.trim(), why: "unparsed AI output" }; }
}

// ---- Unipile client ----
function uniBase() { return String(process.env.UNIPILE_DSN || "").replace(/\/+$/, ""); }
function uniOn() { return !!(process.env.UNIPILE_DSN && process.env.UNIPILE_API_KEY); }
async function uni(path, init) {
  const base = /^https?:/.test(uniBase()) ? uniBase() : "https://" + uniBase();
  const resp = await fetch(base + "/api/v1" + path, Object.assign({}, init, {
    headers: Object.assign({ "X-API-KEY": process.env.UNIPILE_API_KEY, accept: "application/json" }, (init && init.headers) || {}),
  }));
  if (!resp.ok) throw new Error("Unipile " + path + " " + resp.status + " " + (await resp.text()).slice(0, 200));
  return resp.json();
}
async function chatMessages(chatId) {
  const j = await uni("/chats/" + encodeURIComponent(chatId) + "/messages?limit=30");
  return (j.items || []).slice().reverse(); // API returns newest first
}
async function sendChat(chatId, text) {
  const fd = new FormData();
  fd.append("text", text);
  return uni("/chats/" + encodeURIComponent(chatId) + "/messages", { method: "POST", body: fd });
}

// ---- Escalation: email now, text when Twilio is configured ----
async function notifyRachel(subject, body) {
  const out = [];
  const to = process.env.REPLY_BOT_ALERT_EMAIL;
  if (process.env.SENDGRID_API_KEY && to) {
    try {
      const r = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST", headers: { Authorization: "Bearer " + process.env.SENDGRID_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ personalizations: [{ to: [{ email: to }] }], from: { email: process.env.SENDGRID_FROM_EMAIL || to, name: "Bella" },
          subject: subject, content: [{ type: "text/plain", value: body }] }),
      });
      out.push("email " + r.status);
    } catch (e) { out.push("email failed"); }
  }
  const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM, cell = process.env.REPLY_BOT_ALERT_SMS;
  if (sid && tok && from && cell) {
    try {
      const r = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
        method: "POST", headers: { Authorization: "Basic " + Buffer.from(sid + ":" + tok).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ From: from, To: cell, Body: (subject + "\n" + body).slice(0, 1500) }).toString(),
      });
      out.push("sms " + r.status);
    } catch (e) { out.push("sms failed"); }
  }
  return out;
}

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

module.exports = function registerReplyBot(app, deps) {
  const db = deps.db;
  const inflight = new Set();
  let schema = null;
  function ready() {
    if (!schema) schema = (async function () {
      await store.ensureSchema(db);
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_log (
        id SERIAL PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT, candidate_text TEXT, draft TEXT,
        action TEXT NOT NULL, why TEXT, category TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_sent (provider_message_id TEXT PRIMARY KEY, chat_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch(function (e) { schema = null; throw e; });
    return schema;
  }

  async function context(chatId, ev) {
    const raw = await chatMessages(chatId);
    const botIds = new Set((await db.getAll("SELECT provider_message_id FROM reply_bot_sent WHERE chat_id = $1", [chatId])).map(function (r) { return r.provider_message_id; }));
    const messages = raw.filter(function (m) { return m.text; }).map(function (m) {
      return { id: m.id || m.provider_id, fromUs: m.is_sender === 1 || m.is_sender === true, byBot: botIds.has(m.id) || botIds.has(m.provider_id), text: m.text, when: m.timestamp };
    });
    const name = (ev.sender && ev.sender.attendee_name) || "Unknown";
    const parts = name.trim().split(/\s+/);
    let job = null, notes = "";
    const row = await db.getOne(
      "SELECT sc.job_id, sc.review_note, sc.ai_read, j.title, j.public_description, j.description FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id = sc.job_id " +
      "WHERE LOWER(sc.first_name) = LOWER($1) AND LOWER(sc.last_name) = LOWER($2) ORDER BY sc.msg_sent_at DESC NULLS LAST LIMIT 1",
      [parts[0] || "", parts.slice(1).join(" ") || ""]).catch(function () { return null; });
    if (row && row.job_id) {
      job = { id: row.job_id, title: row.title, facts: String(row.public_description || row.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
      const ai = row.ai_read || {};
      notes = [ai.summary, ai.lastInApp && "Last hands-on: " + ai.lastInApp, row.review_note].filter(Boolean).join("\n");
    }
    return { name: name, messages: messages, job: job, notes: notes };
  }

  async function handle(ev) {
    const chatId = ev.chat_id;
    if (!chatId || inflight.has(chatId)) return;
    inflight.add(chatId);
    try {
      await ready();
      let ctx = await context(chatId, ev);
      const lastThem = ctx.messages.filter(function (m) { return !m.fromUs; }).pop();
      const candidateText = ctx.messages.slice(-4).filter(function (m) { return !m.fromUs; }).map(function (m) { return m.text; }).join("\n");
      // Keep the Reply Desk board in sync with what Unipile sees.
      await store.upsertThread(db, { source: ev.account_type === "LINKEDIN" && /recruiter/i.test(JSON.stringify(ev.account_info || {})) ? "recruiter" : "linkedin",
        threadId: chatId, name: ctx.name,
        messages: ctx.messages.map(function (m) { return { sender: m.fromUs ? OWNER_NAME : ctx.name, text: m.text, when: m.when }; }) },
        { ownerName: OWNER_NAME, autoReplyOn: MODE() === "auto" }).catch(function () {});
      const clients = deps.getClients ? await deps.getClients().catch(function () { return []; }) : [];
      const ai = await askClaude(ctx);
      let d = decide({ mode: MODE(), ai: ai, candidateText: candidateText, clients: clients, messages: ctx.messages });
      if (d.send) {
        await sleep(MIN_DELAY_MS + Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS));
        ctx = await context(chatId, ev); // they may have written again, or Rachel answered herself
        const nowLast = ctx.messages[ctx.messages.length - 1];
        if (!nowLast || nowLast.fromUs || (lastThem && nowLast.id !== lastThem.id)) {
          await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'skipped',$5,$6)",
            [chatId, ctx.name, candidateText, ai.reply, nowLast && nowLast.fromUs ? "already answered" : "new message arrived; redrafting", ai.category]);
          if (nowLast && !nowLast.fromUs) { inflight.delete(chatId); return handle(ev); }
          return;
        }
        const sent = await sendChat(chatId, ai.reply);
        if (sent && sent.message_id) await db.query("INSERT INTO reply_bot_sent (provider_message_id, chat_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [sent.message_id, chatId]);
        await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'sent',$5,$6)",
          [chatId, ctx.name, candidateText, ai.reply, ai.why || "", ai.category]);
      } else {
        await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'escalated',$5,$6)",
          [chatId, ctx.name, candidateText, ai.reply, d.why.join("; "), ai.category]);
        const base = process.env.BASE_URL || "https://dashboard.anuraconnect.com";
        await notifyRachel("Bella: " + ctx.name + " needs you",
          ctx.name + (ctx.job ? " (#" + ctx.job.id + " " + (ctx.job.title || "") + ")" : "") + " wrote:\n\"" + String(lastThem ? lastThem.text : "").slice(0, 400) + "\"\n\n" +
          "Why you: " + d.why.join("; ") + "\n\nBella's draft:\n" + (ai.reply || "(none)") + "\n\nReply Desk: " + base + "/m#replies");
      }
    } catch (e) {
      console.error("[ReplyBot] " + e.message);
      notifyRachel("Bella: reply bot error", "Chat " + chatId + ": " + e.message).catch(function () {});
    } finally { inflight.delete(chatId); }
  }

  app.post("/api/unipile/webhook", function (req, res) {
    const key = process.env.UNIPILE_WEBHOOK_KEY;
    if (!key || String(req.query.key || req.get("unipile-auth") || "") !== key) return res.status(401).json({ error: "bad key" });
    res.json({ ok: true }); // answer Unipile fast; work happens after
    const ev = req.body || {};
    if (MODE() === "off" || !uniOn()) return;
    if (ev.event && ev.event !== "message_received") return;
    const self = ev.account_info && ev.account_info.user_id;
    if (ev.sender && self && ev.sender.attendee_provider_id === self) return; // our own outgoing message
    handle(ev);
  });

  app.get("/api/reply-bot/status", async function (req, res) {
    try {
      await ready();
      res.json({ mode: MODE(), unipile: uniOn(), alerts: { email: !!process.env.REPLY_BOT_ALERT_EMAIL, sms: !!process.env.TWILIO_ACCOUNT_SID },
        recent: await db.getAll("SELECT name, action, why, category, draft, created_at FROM reply_bot_log ORDER BY id DESC LIMIT 30") });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
};

module.exports.guard = guard;
module.exports.decide = decide;
module.exports.botStreak = botStreak;
module.exports.userPrompt = userPrompt;
module.exports.isWebhookPath = function (p) { return p === "/api/unipile/webhook"; };
