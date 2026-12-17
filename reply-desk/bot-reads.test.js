"use strict";
// Counts what Bella actually asks LinkedIn for. Every read here is one of a fixed number a day.
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.UNIPILE_API_KEY = "test"; process.env.UNIPILE_ACCOUNT_ID = "acc_t"; process.env.ANTHROPIC_API_KEY = "test"; process.env.REPLY_BOT_MODE = "draft";
delete process.env.SENDGRID_API_KEY; delete process.env.TWILIO_ACCOUNT_SID; delete process.env.UNIPILE_WEBHOOK_KEY;
const realInterval = global.setInterval, realTimeout = global.setTimeout;
global.setInterval = function () { return realInterval(function () {}, 1e8).unref(); };
global.setTimeout = function (f, ms) { const t = realTimeout(f, ms); if (ms > 1000) t.unref(); return t; };
const register = require("./bot"), pull = require("./pull"), unipile = require("../unipile");

const AT = new Date(Date.now() - 60000).toISOString();
function setup(o) {
  const calls = [], routes = {}, read = {}, drafts = {}, seen = {}, profiles = {};
  const messages = o.messages;
  global.fetch = async function (url) {
    const reply = function (j) { return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(j), json: async () => j }; };
    if (/anthropic/.test(url)) return reply({ content: [{ type: "text", text: JSON.stringify(o.ai) }] });
    const path = String(url).split("/acc_t/")[1]; calls.push(path.split("?")[0]);
    if (/^inboxes\/CLASSIC/.test(path)) return reply({ data: o.box === "personal" ? [{ id: o.chat, name: "Dana Lee", last_message: messages[messages.length - 1] }] : [] });
    if (/^inboxes/.test(path)) return reply({ data: o.box === "personal" ? [] : [{ id: o.chat, name: "Dana Lee", last_message: messages[messages.length - 1] }] });
    if (/\/messages$/.test(path.split("?")[0])) return reply({ data: messages });
    if (/participants/.test(path)) return reply({ data: [{ id: "u1", name: "Dana Lee" }] });
    if (/^users/.test(path)) return reply({ id: "u1", headline: "Epic HB", summary: "x".repeat(300), skills: [] , a: 1 });
    return reply({ name: "Dana Lee" });
  };
  const one = async function (sql, p) {
    if (/FROM reply_desk_read/.test(sql)) return read[p[0]] && read[p[0]] >= p[1] ? { ok: 1 } : null;
    if (/FROM reply_desk_seen/.test(sql)) return seen[p[0]] ? { stamp: seen[p[0]] } : null;
    if (/msg_chat_id = \$1 ORDER BY/.test(sql) && /SELECT first_name/.test(sql)) return o.known || null;
    if (/FROM sourcing_candidates sc LEFT JOIN jobs/.test(sql)) return o.job || null;
    if (/SELECT id, last_at, last_text FROM reply_desk_threads/.test(sql)) return { id: 7, last_at: AT, last_text: "Tell me more" };
    if (/SELECT last_at, last_text/.test(sql)) return { last_at: AT, last_text: "Tell me more" };
    if (/FROM reply_desk_drafts/.test(sql)) return drafts[p[0]] && drafts[p[0]].stamp === p[1] ? { payload: drafts[p[0]].payload } : null;
    if (/FROM reply_bot_profiles/.test(sql)) return /fetched_at >/.test(sql) && o.stale ? null : profiles[p[0]] || null;
    return null;
  };
  const db = { ready: true, getOne: one, getAll: async () => [], query: async function (sql, p) {
    if (/INSERT INTO reply_desk_read/.test(sql)) read[p[0]] = p[1];
    if (/INSERT INTO reply_desk_seen/.test(sql)) seen[p[0]] = p[1];
    if (/INSERT INTO reply_desk_drafts/.test(sql)) drafts[p[0]] = { stamp: p[1], payload: JSON.parse(p[2]) };
    if (/INSERT INTO reply_bot_profiles \(chat_id, user_id, text, url/.test(sql)) profiles[p[0]] = { user_id: p[1], text: p[2], url: p[3] };
    return { rows: /RETURNING id/.test(sql) ? [{ id: 7 }] : [], rowCount: 1 };
  } };
  const app = { get() {}, post: function (p, f) { routes[p] = f; } };
  unipile.forget(); register(app, { db: db });
  const hook = async function (message) {
    routes["/api/unipile/webhook"]({ query: {}, get: () => "", body: { type: "message.new", account_id: "acc_t", payload: Object.assign({ chat_id: o.chat }, message) } }, { json() {}, status() { return this; } });
    await new Promise((r) => realTimeout(r, 120));
  };
  const count = (re) => calls.filter((c) => re.test(c)).length;
  return { calls, routes, hook, count, drafts };
}
const MSGS = [{ id: "m1", is_sender: true, text: "Anyone come to mind?", timestamp: new Date(Date.now() - 3600000).toISOString() }, { id: "m2", is_sender: false, text: "Tell me more", timestamp: AT }];
const AI = { action: "send", reply: "Happy to! Are you Epic certified?", fit: "yes", category: "screen", isCandidateConversation: true };
const JOB = { job_id: 1, title: "PM", cand_title: "PM" };

test("K97 our own outgoing message costs no LinkedIn reads", async () => {
  const s = setup({ chat: "RECRUITER_1", messages: MSGS.slice(0, 1), ai: AI, job: JOB });
  await s.hook(MSGS[0]); assert.deepEqual(s.calls, []);
  // Even when the notice doesn't say whose it is: one read, no name or profile lookups.
  await s.hook({ text: "Anyone come to mind?" }); assert.deepEqual(s.calls, ["chats/RECRUITER_1/messages"]);
});

test("K97 one reply is read once, by the notice, the inbox look and Today together", async () => {
  const s = setup({ chat: "RECRUITER_2", messages: MSGS, ai: AI, job: JOB, known: { first_name: "Dana", last_name: "Lee" } });
  await s.hook(MSGS[1]);
  assert.equal(s.count(/messages$/), 1); assert.equal(s.count(/^chats\/RECRUITER_2$/), 0, "the name came from our own list");
  await pull.current.run(); assert.equal(s.count(/messages$/), 1);
  let out; await s.routes["/api/reply-bot/draft"]({ body: { threadPk: 7 } }, { json: (j) => { out = j; }, status() { return this; } });
  assert.equal(out.cached, true); assert.equal(out.draft, AI.reply); assert.equal(s.count(/messages$/), 1);
  // They write again: that one is read.
  MSGS.push({ id: "m3", is_sender: false, text: "And the travel?", timestamp: new Date().toISOString() });
  await s.hook(MSGS[2]); assert.equal(s.count(/messages$/), 2); MSGS.pop();
});

test("K97 a personal message that isn't about recruiting never opens their profile", async () => {
  const s = setup({ chat: "CLASSIC_3", box: "personal", messages: MSGS, ai: Object.assign({}, AI, { isCandidateConversation: false }) });
  await s.hook(MSGS[1]); assert.equal(s.count(/^users/), 0); assert.equal(s.count(/participants/), 0);
  const c = setup({ chat: "CLASSIC_4", box: "personal", messages: MSGS, ai: AI });
  await c.hook(MSGS[1]); assert.equal(c.count(/^users/), 1, "a candidate's profile is still read");
});

test("K97 who is in a conversation is asked once", async () => {
  const s = setup({ chat: "RECRUITER_5", messages: MSGS.slice(), ai: AI, job: JOB, stale: true });
  await s.hook(MSGS[1]); assert.equal(s.count(/participants/), 1);
  await s.hook(MSGS[1]); assert.equal(s.count(/participants/), 1);
});
