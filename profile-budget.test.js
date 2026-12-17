"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("./profile-budget");

test("K96 sourcing stops opening profiles while 25 of the day's lookups are still left for sending", async () => {
  assert.equal(b.forSourcing(0, 100), 75); assert.equal(b.forSourcing(60, 100), 15); assert.equal(b.forSourcing(75, 100), 0); assert.equal(b.forSourcing(99, 100), 0);
  assert.equal(b.forSourcing(60, 250), 165, "a higher limit in Unipile gives sourcing more");
  const rows = []; const db = { query: async (q, v) => { if (/^INSERT/.test(q)) rows.push(v[0]); return {}; }, getOne: async () => ({ n: rows.length }) };
  const l = b.create(db); assert.equal(await l.left(), 75); await l.spent("sourcing"); await l.spent("sending"); assert.equal(await l.left(), 73);
  const down = b.create({ query: async () => { throw new Error("db down"); }, getOne: async () => null });
  await down.spent("x"); assert.equal(await down.left(), Infinity, "if it can't count, sourcing carries on as before");
});
