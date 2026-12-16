"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { csv, cell } = require("./people-db");

test("K71 the spreadsheet opens cleanly and nothing in a profile runs as a formula", () => {
  assert.equal(cell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(cell([328, 460]), '"#328 #460"'); assert.equal(cell(null), '""');
  const out = csv([{ name: "A, B", summary: "line\nbreak", first_seen: new Date("2026-12-16T00:00:00Z") }]).split("\r\n");
  assert.equal(out.length, 2); assert.match(out[0], /^\ufeff"Name","Title"/); assert.match(out[1], /^"A, B",/); assert.match(out[1], /"2026-12-16"/);
});
