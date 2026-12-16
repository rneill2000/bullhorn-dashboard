"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { score, sameApp } = require("./a-score");
const HB = { app: "Resolute HB" };

test("ex-Epic implementation, HB certified, consulting, current = A", function () {
  const r = score({ epicAlumni: true, epicRole: "implementation", certifications: ["Resolute Hospital Billing"], currentType: "consultant_w2", lastHandsOnBuild: "current", stints: { avgMonths: 20, under6mo: 0 } }, HB);
  assert.strictEqual(r.band, "A"); assert.ok(r.score >= 90, r.score);
});
test("fresh out of Epic counts like consulting", function () {
  const d = new Date(); d.setMonth(d.getMonth() - 10);
  const r = score({ epicAlumni: true, epicRole: "technical_services", epicLeftDate: d.toISOString().slice(0, 7), certifications: ["Resolute HB"], currentType: "unknown", lastHandsOnBuild: "current" }, HB);
  assert.ok(/fresh out of Epic/.test(r.why)); assert.strictEqual(r.band, "A");
});
test("credentialed, trainers and uncertified are out", function () {
  assert.strictEqual(score({ credentialed: true }, HB).out, "credentialed");
  assert.strictEqual(score({ roleType: "trainer", certifications: ["HB"] }, HB).out, "trainer/support");
  assert.strictEqual(score({ certifications: [] }, HB).out, "not Epic certified");
});
test("long HB tenure without Epic pedigree is a B, stale build drops it", function () {
  const b = score({ certifications: ["Resolute HB"], currentType: "health_system_fte", lastHandsOnBuild: "current", stints: { avgMonths: 60 } }, HB);
  assert.strictEqual(b.band, "B");
  const stale = score({ certifications: ["Resolute HB"], currentType: "health_system_fte", lastHandsOnBuild: "2021-03" }, HB);
  assert.strictEqual(stale.band, "C");
});
test("app matching handles Epic naming", function () {
  assert.ok(sameApp("Epic Resolute Hospital Billing", "Resolute HB"));
  assert.ok(!sameApp("Cadence", "Resolute HB"));
});
