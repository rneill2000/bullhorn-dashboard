"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { score, sameApp, pmEvidence } = require("./a-score");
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

const RCPM = { role: "pm", app: "Resolute HB", apps: ["Resolute PB", "Cadence", "Grand Central", "HIM"] };
test("K62 PM roles: a real project manager outranks a better-credentialed engineer, who is out", function () {
  const pm = score({ title: "Integration Project Manager", roleType: "pm", epicAlumni: true, epicRole: "implementation", certifications: ["Epic Grand Central"], lastHandsOnBuild: "2022-01" }, RCPM);
  const eng = score({ title: "Senior Solutions Engineer", roleType: "consultant", epicAlumni: true, epicRole: "technical_services", certifications: ["Resolute HB", "Resolute PB"], currentType: "consultant_w2", lastHandsOnBuild: "current" }, RCPM);
  assert.strictEqual(pm.band, "A"); assert.ok(/project manager/.test(pm.why)); assert.ok(!/last hands-on/.test(pm.why), "PMs aren't marked down for not building");
  assert.strictEqual(eng.out, "not a project manager");
});
test("K62 PM roles: team leads and Epic installers are a maybe, never strong", function () {
  const f = { roleType: "consultant", epicAlumni: true, epicRole: "implementation", certifications: ["Resolute HB"], currentType: "consultant_w2", lastHandsOnBuild: "current" };
  const r = score(f, RCPM);
  assert.strictEqual(r.band, "B"); assert.ok(/confirm PM work/.test(r.why));
});
test("K62 PM evidence: titles, current roles and PMP count; account and case managers don't", function () {
  assert.strictEqual(pmEvidence({ title: "Sr. Program Manager" }), "yes");
  assert.strictEqual(pmEvidence({ currentRoles: [{ title: "Epic PMO Lead" }] }), "yes");
  assert.strictEqual(pmEvidence({ certifications: ["PMP"] }), "yes");
  for (const t of ["Account Manager", "Case Manager", "EPIC CDM Project Coordinator", "PM&R Analyst"]) assert.strictEqual(pmEvidence({ title: t }), "no", t);
});
test("K62 analyst roles are scored as before", function () {
  assert.strictEqual(score({ roleType: "analyst", certifications: ["Resolute HB"], currentType: "health_system_fte", lastHandsOnBuild: "current", stints: { avgMonths: 60 } }, { role: "analyst", app: "Resolute HB" }).band, "B");
});
