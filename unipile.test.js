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
  return { c, calls, tick: ms => { t += ms; } };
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

test("K96 searches stop reading profiles early so messages can still be sent; a real limit is believed for the day", async () => {
  unipile.resetLookups();
  const ok = () => res(200, "{}"), s = setup(Array.from({ length: 200 }, ok));
  for (let i = 0; i < 70; i++) await s.c.call("/acc_1/users/p" + i, undefined, { low: true });
  await assert.rejects(s.c.call("/acc_1/users/p70", undefined, { low: true }), e => e.rateLimited && e.saving && /kept for sending/.test(unipile.explain(e)));
  assert.equal(s.calls.length, 70, "the 71st search read never reaches LinkedIn");
  await s.c.call("/acc_1/users/ann?variant=linkedin_classic"); assert.equal(s.calls.length, 71, "a lookup for a message still goes");
  await s.c.call("/acc_1/linkedin/recruiter/search/people", { method: "POST", body: "{}" }, { low: true }); assert.equal(s.calls.length, 72, "searching isn't a lookup");
  s.tick(36 * 3600000); await s.c.call("/acc_1/users/p71", undefined, { low: true }); assert.equal(unipile.lookups(36 * 3600000).used, 1, "a new day starts from zero");
  unipile.resetLookups();
  const l = setup([res(429, "{}"), ok()]);
  await assert.rejects(l.c.call("/acc_1/users/a")); await assert.rejects(l.c.call("/acc_1/users/b", undefined, { low: true }), e => e.saving); assert.equal(l.calls.length, 1);
  unipile.resetLookups();
});
