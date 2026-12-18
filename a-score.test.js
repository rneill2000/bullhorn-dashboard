"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { score, sameApp, pmEvidence } = require("./a-score");
const a = require("./a-score");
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

test("a certification without build in the job's app is a maybe to ask, never an A", function () {
  const job = { app: "MyChart", apps: ["MyChart", "Cadence"], role: "analyst" };
  const epic = { epicAlumni: true, epicRole: "implementation", currentType: "consultant_w2", certifications: ["MyChart", "Willow"], stints: { avgMonths: 20 } };
  // Ex-Epic, consults, MyChart certified, but their work is Willow: everything that used to make an A.
  const certOnly = a.score(Object.assign({ mainApp: "Willow", buildYears: { Willow: 6 } }, epic), job);
  assert.equal(certOnly.band, "B");
  assert.ok(certOnly.score <= 69);
  assert.match(certOnly.why, /no MyChart build on record, so ask/);
  assert.match(certOnly.ask, /hands-on MyChart build/);
  // Same person whose main app is MyChart: an A, and ahead of everyone else.
  const main = a.score(Object.assign({ mainApp: "Epic MyChart", buildYears: { MyChart: 6 } }, epic), job);
  assert.equal(main.band, "A");
  assert.match(main.why, /MyChart is their main app/);
  assert.equal(main.ask, null);
  // Built in it, though deepest elsewhere: counts, a little less.
  const some = a.score(Object.assign({ mainApp: "Willow", buildYears: { Willow: 6, MyChart: 2 } }, epic), job);
  assert.match(some.why, /has built in MyChart/);
  assert.ok(main.score >= some.score && some.score > certOnly.score);
  // Main app is another one the job accepts: not capped, but she asks.
  const alt = a.score(Object.assign({ mainApp: "Cadence", buildYears: { Cadence: 6 } }, epic), job);
  assert.match(alt.ask, /MyChart build/);
  assert.ok(main.score > alt.score);
});

test("a LinkedIn read's build date only counts for the app it was read for", function () {
  const job = { app: "MyChart", role: "analyst" };
  const f = { certifications: ["MyChart"], mainApp: "", lastHandsOnBuild: "current", epicAlumni: true, epicRole: "application", currentType: "consultant_w2" };
  assert.equal(a.handsOn(Object.assign({ forApp: "MyChart" }, f), job), "some");
  assert.equal(a.handsOn(f, job), "some");
  assert.equal(a.handsOn(Object.assign({ forApp: "Resolute HB" }, f), job), "none");
  assert.equal(a.handsOn(Object.assign({ forApp: "?" }, f), job), "none");
  assert.equal(a.score(Object.assign({ forApp: "Resolute HB" }, f), job).band, "B");
  assert.doesNotMatch(a.score(Object.assign({ forApp: "Resolute HB" }, f), job).why, /hands-on now/);
});

test("project manager jobs are not held to build", function () {
  const sc = a.score({ certifications: ["Resolute HB"], mainApp: "Cadence", roleType: "pm", title: "Epic Project Manager", epicAlumni: true, epicRole: "implementation", currentType: "consultant_w2" }, { app: "Resolute HB", role: "pm" });
  assert.equal(sc.ask, null);
  assert.equal(sc.band, "A");
});

test("the best firms count: Medix, Evergreen and Incisive most, Pivot Point next", function () {
  const job = { app: "MyChart", role: "analyst" };
  const base = { certifications: ["MyChart"], mainApp: "MyChart", currentType: "consultant_w2" };
  const plain = a.score(base, job).score;
  const medix = a.score(Object.assign({ company: "Medix Technology" }, base), job);
  const pivot = a.score(Object.assign({ competitorFirms: ["Pivot Point Consulting"] }, base), job);
  assert.equal(medix.score, plain + 12);
  assert.match(medix.why, /at Medix Technology, one of the best firms/);
  assert.equal(pivot.score, plain + 6);
  assert.match(pivot.why, /was at Pivot Point Consulting/);
  assert.equal(a.firm({ company: "EvergreenHealth" }), null); // a hospital, not the firm
  assert.equal(a.firm({ company: "Evergreen Healthcare Partners" }).tier, 1);
  assert.equal(a.firm({ company: "Health Data Movers" }).tier, 2); // with Pivot Point (Rachel, Dec 18 2026)
  assert.equal(a.firm({ company: "Pivot Point Consulting", competitorFirms: ["Medix"] }).name, "Medix"); // the better firm wins
  assert.equal(a.firm({ company: "Nordic", competitorFirms: ["Incisive"] }).now, false);
  assert.equal(a.firm({ company: "Mayo Clinic" }), null);
});

test("PB and HB are different skills: both certifications, one main app", function () {
  const f = { certifications: ["Resolute HB", "Resolute PB"], mainApp: "Resolute PB", buildYears: { "Resolute PB": 8 }, epicAlumni: true, epicRole: "implementation", currentType: "consultant_w2" };
  const hb = a.score(f, { app: "Resolute HB", apps: ["Resolute HB"], role: "analyst" });
  assert.equal(hb.band, "B");
  assert.match(hb.why, /no Resolute HB build on record, so ask/);
  const pb = a.score(f, { app: "Resolute PB", apps: ["Resolute PB"], role: "analyst" });
  assert.equal(pb.band, "A");
  assert.equal(a.handsOn({ mainApp: "Professional Billing" }, { app: "Resolute HB" }), "none");
});

test("K120 open to work never excludes anyone; it counts most for a health-system employee", function () {
  const job = { app: "MyChart", role: "analyst" }, base = { certifications: ["MyChart"], mainApp: "MyChart" };
  const fte = Object.assign({ currentType: "health_system_fte" }, base), con = Object.assign({ currentType: "consultant_w2" }, base);
  assert.equal(a.score(Object.assign({ openToWork: true }, fte), job).score, a.score(fte, job).score + 10);
  assert.match(a.score(Object.assign({ openToWork: true }, fte), job).why, /open to work while employed by a health system/);
  assert.equal(a.score(Object.assign({ openToWork: true }, con), job).score, a.score(con, job).score + 3);
  // Not showing it changes nothing: same score, same band, not out.
  assert.deepEqual([a.score(Object.assign({ openToWork: false }, con), job).score, a.score(Object.assign({ openToWork: false }, con), job).out], [a.score(con, job).score, undefined]);
});
