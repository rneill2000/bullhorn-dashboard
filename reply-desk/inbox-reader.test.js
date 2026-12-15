"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("./inbox-reader");

// Tuesday Dec 15, 2026, 10:45 in Madison
const NOW = new Date(2026, 11, 15, 10, 45);

test("parses every stamp format seen on the live inboxes", function () {
  const day = s => { const d = r.parseLinkedInTime(s, NOW); return d && [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-"); };
  assert.equal(day("10:15 AM"), "2026-12-15");
  assert.equal(day("Yesterday"), "2026-12-14");
  assert.equal(day("MONDAY"), "2026-12-14");
  assert.equal(day("Fri"), "2026-12-11");
  assert.equal(day("Dec 10"), "2026-12-10");
  assert.equal(day("NOV 16"), "2026-11-16");
  assert.equal(day("NOV 4, 2024"), "2024-11-4");
  assert.equal(r.parseLinkedInTime("sometime", NOW), null);
});

test("a date later in the year than today belongs to last year", function () {
  const jan = new Date(2027, 0, 3, 9, 0);
  assert.equal(r.parseLinkedInTime("Dec 30", jan).getFullYear(), 2026);
});

test("window starts Dec 15: older threads are left alone, undatable ones are kept and flagged", function () {
  const rows = [
    { name: "New reply", whenRaw: "9:02 AM" },
    { name: "Stephanie", whenRaw: "Dec 10" },
    { name: "Weird stamp", whenRaw: "just now-ish" },
  ];
  const kept = r.inWindow(rows, r.REPLY_DESK_START, NOW);
  assert.deepEqual(kept.map(k => k.name), ["New reply", "Weird stamp"]);
  assert.equal(kept[1].unparsedTime, true);
});

test("needs a reply only when the candidate spoke last", function () {
  assert.equal(r.needsReply({ messages: [{ sender: "Rachel Neill" }, { sender: "Terri Couts" }] }, "Rachel Neill"), true);
  assert.equal(r.needsReply({ messages: [{ sender: "Terri Couts" }, { sender: "Rachel Neill" }] }, "Rachel Neill"), false);
  assert.equal(r.needsReply({ messages: [] }, "Rachel Neill"), false);
});

test("an empty page is an error, never an empty inbox", function () {
  assert.throws(() => r.selfCheck([], "recruiter"), /markup probably changed/);
});
