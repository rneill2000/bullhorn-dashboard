"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const unipile = require("./unipile");

const res = (status, body, headers) => ({ ok: status < 300, status, text: async () => body || "", headers: { get: k => (headers || {})[k] || null } });
const CONFLICT = '{"type":"provider/session_conflict"}';
function setup(replies) {
  const calls = []; let t = 0;
  const c = unipile.create({ base: () => "https://u", account: () => "acc_1", key: () => "k", now: () => t,
    fetch: async (u, i) => { calls.push(((i && i.method) || "GET") + " " + u.replace("https://u", "")); return replies.shift(); } });
  return { c, calls, tick: ms => { t += ms; }, get t() { return t; } };
}

test("K58 a Recruiter seat conflict signs out the other sessions and retries once", async () => {
  const s = setup([res(409, CONFLICT), res(204), res(200, '{"items":[1]}')]);
  assert.deepEqual(await s.c.call("/acc_1/linkedin/recruiter/search/people", { method: "POST" }, { takeSeat: true }), { items: [1] });
  assert.deepEqual(s.calls, ["POST /acc_1/linkedin/recruiter/search/people", "POST /acc_1/linkedin/recruiter/sessions/sign-out-others", "POST /acc_1/linkedin/recruiter/search/people"]);
});

test("K58 it never fights over the seat: one takeover per 5 minutes, and only when asked", async () => {
  const s = setup([res(409, CONFLICT), res(204), res(409, CONFLICT), res(409, CONFLICT), res(409, CONFLICT), res(204), res(200, "{}"), res(409, CONFLICT)]);
  await assert.rejects(s.c.call("/a", {}, { takeSeat: true }), e => e.sessionConflict);
  await assert.rejects(s.c.call("/a", {}, { takeSeat: true }), e => e.sessionConflict);
  assert.equal(s.calls.filter(c => /sign-out/.test(c)).length, 1);
  s.tick(6 * 60 * 1000);
  // the seat is still contested: the next call may take it again, once
  await s.c.call("/a", {}, { takeSeat: true }).catch(() => {});
  assert.equal(s.calls.filter(c => /sign-out/.test(c)).length, 2);
  await s.c.call("/a", {}).catch(() => {});
  assert.equal(s.calls.filter(c => /sign-out/.test(c)).length, 2);
});

test("K59 a rate limit is named, with the wait, and not retried", async () => {
  const s = setup([res(429, '{"title":"We only allow 100 requests"}', { "retry-after": "10800" })]);
  await assert.rejects(s.c.call("/a", {}, { takeSeat: true }), e => e.rateLimited && e.retryAfterSec === 10800 && /about 3 hr/.test(unipile.explain(e)));
  assert.equal(s.calls.length, 1);
});

test("K59 profile reads wait their turn, and one failure doesn't jam the line", async () => {
  const waits = [], done = [];
  const p = unipile.pacer(6500, 0, async ms => { waits.push(ms); });
  await Promise.all([p(async () => done.push(1)), p(async () => { throw new Error("x"); }).catch(() => {}), p(async () => done.push(3))]);
  assert.deepEqual(waits, [6500, 6500]);
  assert.deepEqual(done, [1, 3]);
});

test("K84 a caller can refuse a saved copy", async () => {
  const seen = []; const c = unipile.create({ base: () => "", account: () => "acc", key: () => "k", fetch: async (u, i) => { seen.push(i.headers["cache-control"]); return res(200, "{}"); } });
  await c.call("/a"); await c.call("/a", undefined, { maxAge: 0 }); await c.call("/a", undefined, { maxAge: 30 });
  assert.deepEqual(seen, [undefined, "no-cache", "max-age=30"]);
  const bot = require("node:fs").readFileSync(require("node:path").join(__dirname, "reply-desk/bot.js"), "utf8");
  assert.match(bot, /perPage\(inbox\), undefined, 0\)\); \},/, "the inbox look asks fresh");
});

test("K96 each kind of call has its own limit: one used up is held without asking again, the others go on, and it is tried again after 15 minutes", async () => {
  unipile.forget();
  const s = setup([res(429, '{"type":"api/too_many_requests"}', { "retry-after": "25200" }), res(200, '{"items":[]}'), res(200, '{"ok":1}')]);
  await assert.rejects(s.c.call("/acc_1/chats/RECRUITER_2-abc/messages?limit=30"), e => e.rateLimited && /limit for reading conversations is used up; try again in about 7 hr/.test(unipile.explain(e)));
  await assert.rejects(s.c.call("/acc_1/chats/RECRUITER_9-xyz/messages?limit=30"), e => e.rateLimited && e.held && e.retryAfterSec === 25200); // another conversation, same counter
  assert.equal(s.calls.length, 1, "the second one never reached Unipile");
  assert.deepEqual(await s.c.call("/acc_1/inboxes/RECRUITER_PRIMARY/chats?limit=50"), { items: [] }); // a different counter
  assert.equal(unipile.limits(0).length, 1); assert.equal(unipile.limits(0)[0].what, "reading conversations"); assert.match(unipile.limitsText(0), /reading conversations is used up until about .* Central/);
  s.tick(16 * 60000); // she may have raised the limit in Unipile
  assert.deepEqual(await s.c.call("/acc_1/chats/RECRUITER_2-abc/messages?limit=30"), { ok: 1 }); assert.equal(unipile.limits(s.t).length, 0);
  assert.equal(unipile.routeOf("/acc_1/users/ann?variant=linkedin_classic"), "GET users/:id"); assert.equal(unipile.routeOf("/acc_1/chats/c1/messages/send", "POST"), "POST chats/:id/messages/send");
  assert.equal(unipile.routeOf("/acc_1/inboxes/CLASSIC_PRIMARY/chats/send", "post"), "POST inboxes/:id/chats/send");
});
