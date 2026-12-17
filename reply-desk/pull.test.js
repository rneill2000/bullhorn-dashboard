"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const pull = require("./pull");

function setup(chats, o) {
  o = o || {}; const seen = {}, log = []; let t = Date.parse("2026-12-16T18:00:00Z");
  const p = pull.create(Object.assign({ now: () => t, list: async (i) => { log.push("list"); return i === "RECRUITER_PRIMARY" ? chats : []; },
    norm: m => ({ text: m.text || "", when: m.timestamp, fromUs: !!m.is_sender }), seen: { get: async id => seen[id], set: async (id, s) => { seen[id] = s; } },
    ours: async c => { log.push("ours " + c.id); }, theirs: async c => { log.push("theirs " + c.id); return true; }, saveTime: async x => log.push("time") }, o));
  return { p, log, seen, later: ms => { t += ms; } };
}
const C = (id, o) => ({ id, last_message: Object.assign({ text: "hi", timestamp: "2026-12-16T17:50:00Z" }, o) });

test("K77 a look opens only conversations where they wrote something new", async () => {
  const chats = [C("a"), C("b", { is_sender: true }), C("c", { timestamp: "2026-12-01T00:00:00Z" })], s = setup(chats);
  assert.equal((await s.p.run()).fresh, 1); assert.deepEqual(s.log, ["list", "theirs a", "ours b", "list", "time"]);
  assert.equal((await s.p.run()).recent, true); // just looked
  s.later(3 * 60000); s.log.length = 0; await s.p.run(); assert.deepEqual(s.log, ["list", "list", "time"]);
  chats[0] = C("a", { text: "hi", timestamp: "2026-12-16T18:02:00Z" }); s.later(3 * 60000); s.log.length = 0; await s.p.run(); assert.ok(s.log.includes("theirs a"));
});

test("K77 one that couldn't be opened is tried again; a limit stops the looking and is said out loud", async () => {
  let ok = false; const s = setup([C("a")], { theirs: async () => ok });
  const r = await s.p.run(); assert.equal(r.failed, 1); assert.match(s.p.problem(), /couldn't be opened/);
  ok = true; s.later(3 * 60000); assert.equal((await s.p.run()).fresh, 1); assert.equal(s.p.problem(), "");
  const l = setup([], { list: async () => { throw Object.assign(new Error("429"), { rateLimited: true, retryAfterSec: 3600 }); }, explain: () => "limit used up" });
  await l.p.run(); assert.equal(l.p.problem(), "Recruiter inbox: limit used up"); assert.ok(!l.log.includes("time"));
  l.later(10 * 60000); assert.equal((await l.p.run()).recent, true);
});

test("K77 it looks every 20 minutes between 7am and 9pm Central, and callers share one look", async () => {
  const s = setup([]); assert.equal(s.p.due(), true);
  await Promise.all([s.p.run(), s.p.run()]); assert.equal(s.log.filter(x => x === "list").length, 2);
  assert.equal(s.p.due(), false); s.later(21 * 60000); assert.equal(s.p.due(), true); s.later(12 * 3600000); assert.equal(s.p.due(), false);
});

test("K77 one inbox refusing doesn't hide the other", async () => {
  const s = setup([], { list: async (i) => { if (i === "RECRUITER_PRIMARY") throw new Error("400"); return [C("p")]; } });
  const r = await s.p.run(); assert.equal(r.fresh, 1); assert.equal(r.problem, "Recruiter inbox: 400"); assert.ok(s.log.includes("time"));
});

test("K96 the newest message from the inbox list is handed on, so a conversation that can't be opened still shows what they said", async () => {
  let got = null; const s = setup([C("a", { text: "Yes, I'm interested" })], { theirs: async (c, m) => { got = m; return true; } });
  await s.p.run(); assert.equal(got.text, "Yes, I'm interested"); assert.equal(got.fromUs, false);
});
