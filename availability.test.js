"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const a = require("./availability");

const NOW = Date.parse("2026-12-17T15:00:00Z");
const said = (text) => [{ ours: true, text: "Who do you know? The job starts 2/1/2027.", at: NOW - 864e5 }, { ours: false, text: text, at: NOW }];

test("K95 only messages that talk about timing are read for a free date", () => {
  ["I'm not available until March", "My contract ends in April", "rolling off at the end of Q1", "Free after the go-live in May", "Not looking right now, maybe next year", "wrapping up mid February"].forEach((t) => assert.equal(a.hint(t), true, t));
  ["Thanks, here's my email", "Sure, call me at 608-555-0100", "Who is the client?"].forEach((t) => assert.equal(a.hint(t), false, t));
});

test("K95 a free date is theirs, real, and in range; their words are only kept if they wrote them", async () => {
  let asked = 0; const ask = (j) => async (sys, user) => { asked++; assert.match(sys, /A month alone is its first day\. 'End of March' is its last day, March 31/); assert.match(user, /TODAY: 2026-12-17/); assert.match(user, /THE PERSON \(2026-12-17\): /); return j; };
  assert.deepEqual(await a.read(said("I'm on a contract and not available until March."), NOW, ask({ date: "2027-03-01", said: "not available until March" })), { date: "2027-03-01", said: "not available until March", openNow: false });
  assert.equal((await a.read(said("Not available until March."), NOW, ask({ date: "2027-03-01", said: "I will be free in spring, promise" }))).said, "", "words they didn't write aren't quoted");
  assert.equal(await a.read(said("Thanks, call me."), NOW, ask({ date: "2027-03-01" })), null); assert.equal(asked, 2, "no timing words, no AI call");
  assert.equal(await a.read([{ ours: true, text: "Are you available until March?", at: NOW }], NOW, ask({ date: "2027-03-01" })), null, "Rachel's words don't count");
  for (const bad of ["", "March", "2027-02-30", "2025-01-01", "2031-01-01", "2027-3-1"]) assert.equal(await a.read(said("not available until later"), NOW, ask({ date: bad })), null, bad);
  assert.equal(a.label("2027-03-01"), "March 1, 2027"); assert.equal(a.iso(a.ms("2027-03-01")), "2027-03-01");
});
