"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const n = require("./role-notes");

test("K70 Rachel's notes and skip reasons go to Bella, newest first", async () => {
  const db = { getAll: async (q, v) => /sourcing_requests/.test(q) ? [{ id: 9, must_haves: "No clinical PMs" }, { id: 4, must_haves: "PMP" }] : (assert.equal(v[1], "Bella: %"), [{ title: "Clinical PM", company: "X", review_note: "Wrong kind of role" }]) };
  const t = n.asText(await n.forJob(db, 328));
  assert.ok(t.indexOf("No clinical PMs") < t.indexOf("PMP")); assert.match(t, /Clinical PM at X: Wrong kind of role/);
  assert.equal(n.asText({ notes: [], skips: [] }), "");
});

test("K70 only a clear miss comes off; a failed check or missing answer takes nobody off", async () => {
  const a = { title: "Clinical PM" }, b = { title: "Rev cycle PM" }, c = { title: "PM" };
  const off = await n.screen([a, b, c], { title: "PM" }, "- no clinical", async (s, u) => { assert.match(u, /no clinical/); return { data: { people: [{ n: 1, remove: true, why: "clinical only" }, { n: 2, remove: false }, { n: 99, remove: true }] } }; });
  assert.deepEqual([...off], [[a, "clinical only"]]);
  const err = console.error; console.error = () => {};
  assert.equal((await n.screen([a], {}, "x", async () => { throw new Error("down"); })).size, 0); console.error = err;
  assert.equal((await n.screen([a], {}, "", async () => { throw new Error("never called"); })).size, 0);
});
