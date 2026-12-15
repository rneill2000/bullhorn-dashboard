"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { applyJobFilters } = require("./smart-match-filter");

const START = Date.UTC(2027, 0, 4); // Jan 4, 2027
const DAY = 86400000;

function cand(id, extra) {
  return Object.assign({ id: id, status: "Active", title: "Epic Beaker Analyst", availMs: null, matchFactors: [] }, extra);
}

test("drops people already on the job, with their submission status", function () {
  const onJob = new Map([[2, "Reached Out"]]);
  const r = applyJobFilters([cand(1), cand(2)], { startMs: START, onJob: onJob });
  assert.deepEqual(r.kept.map(c => c.id), [1]);
  assert.equal(r.excluded[0].excludedReason, "Already on this job (Reached Out)");
  assert.equal(r.counts.onJob, 1);
});

test("drops people who free up after the start plus grace", function () {
  const r = applyJobFilters([
    cand(1, { availMs: START + 10 * DAY }),        // inside 14-day grace
    cand(2, { availMs: Date.UTC(2027, 2, 27) }),   // Mar 27 — Holtz Ludlam case
    cand(3, { availMs: Date.UTC(2026, 10, 1) }),   // already free
  ], { startMs: START });
  assert.deepEqual(r.kept.map(c => c.id), [1, 3]);
  assert.match(r.excluded[0].excludedReason, /Available 3\/27\/2027, after the 1\/4\/2027 start/);
});

test("keeps unknown availability but flags it to confirm", function () {
  const r = applyJobFilters([cand(1), cand(2, { availMs: 0 })], { startMs: START });
  assert.equal(r.kept.length, 2);
  assert.ok(r.kept.every(c => c.availabilityUnknown));
  assert.match(r.kept[0].matchFactors.at(-1), /confirm before submitting/);
  assert.equal(r.counts.unknownAvailability, 2);
});

test("never keeps DNU, whatever the score", function () {
  const r = applyJobFilters([cand(1, { status: "DNU" })], { startMs: START });
  assert.equal(r.kept.length, 0);
  assert.equal(r.counts.doNotContact, 1);
});

test("no start date on the job: availability filter is off", function () {
  const r = applyJobFilters([cand(1, { availMs: Date.UTC(2028, 0, 1) })], { startMs: null });
  assert.equal(r.kept.length, 1);
});

const { trainerOrGoLive } = require("./smart-match-filter");

test("drops credentialed, principal and application trainers and go-live support", function () {
  const titles = [
    "Epic Cupid and Radiant Principal Trainer, Manager",
    "Credentialed Trainer - Beaker",
    "Epic CT / Beaker",
    "Interim Epic Training Manager Enterprise Info",
    "ATE - Go-Live Support",
    "Go Live Support Consultant",
    "At-the-Elbow Support Specialist",
    "Command Center Lead",
    "Epic Super User Coordinator",
    "Principal Trainer",
  ];
  titles.forEach(function (t) { assert.ok(trainerOrGoLive({ title: t }), t); });
  const r = applyJobFilters(titles.map((t, i) => cand(i + 1, { title: t })), { startMs: START });
  assert.equal(r.kept.length, 0);
  assert.equal(r.counts.trainerOrGoLive, titles.length);
});

test("keeps real PMs and analysts, including ones whose words only look close", function () {
  const titles = [
    "Epic Beaker Project Manager",
    "Beaker/Aura/Integration PM",
    "Senior Implementation Project Manager (Epic Beaker)",
    "Epic Beaker Lead Analyst",
    "Director Clinical AND Ancillary Applications",
    "Patient Access Manager",
    "Project Manager at UW Health",
    "Go-Live Readiness Project Manager",
  ];
  titles.forEach(function (t) { assert.equal(trainerOrGoLive({ title: t }), null, t); });
});

test("preferred role counts too", function () {
  assert.ok(trainerOrGoLive({ title: "Epic consultant", preferredRole: "Credentialed Trainer" }));
});

const { roleFit } = require("./smart-match-filter");

test("only analysts, PMs, program managers and application leadership fit", function () {
  [
    "Epic Beaker Analyst", "Beaker/Aura/Integration PM", "Epic PM/PgM/Director",
    "Senior Implementation Program Manager", "Ancillary and Integration Applications Manager",
    "Director Clinical AND Ancillary Applications", "Epic Applications Team Lead", "IS Project Manager",
    "Senior Epic Consultant Hospital Billing", "HB Consultant",
  ].forEach(function (t) { assert.equal(roleFit({ title: t }), "fit", t); });
  [
    "Case Manager Community Support", "Account Manager", "Medical Technologist Laboratory Manager",
    "Medical Laboratory Scientist Micro/Molecular", "Manager of Analytics and AI Imaging Services",
  ].forEach(function (t) { assert.equal(roleFit({ title: t }), "no", t); });
  assert.equal(roleFit({ title: "" }), "unknown");
  assert.equal(roleFit({ title: "Director" }), "unknown");
  assert.equal(roleFit({ title: "Senior Consultant" }), "fit"); // consultants count as analyst-type
});

test("no title: kept, flagged to confirm role", function () {
  const r = applyJobFilters([cand(1, { title: "" })], { startMs: START });
  assert.equal(r.kept.length, 1);
  assert.ok(r.kept[0].matchFactors.some(f => /confirm analyst\/PM role/.test(f)));
});

const { jobRoleType } = require("./smart-match-filter");

test("the job's title decides PM vs analyst", function () {
  assert.equal(jobRoleType("York County Lab Project Manager"), "pm");
  assert.equal(jobRoleType("York County Site Project Manager"), "pm");
  assert.equal(jobRoleType("Product/Project Lead (Beaker/Prelude)"), "pm");
  assert.equal(jobRoleType("Epic Beaker Analyst"), "analyst");
  assert.equal(jobRoleType("Resolute PB Build Consultant"), "analyst");
});

test("a PM job drops analysts but keeps PMs and analyst-PM hybrids", function () {
  const people = [
    cand(1, { title: "Epic Beaker Project Manager" }),
    cand(2, { title: "Epic Beaker Lead Analyst Contract" }),
    cand(3, { title: "Epic Beaker Analyst / Lab Operations PM" }),
    cand(4, { title: "Lead PB Analyst" }),
    cand(5, { title: "Director Clinical AND Ancillary Applications" }),
  ];
  const r = applyJobFilters(people, { startMs: START, jobTitle: "York County Lab Project Manager" });
  assert.deepEqual(r.kept.map(c => c.id), [1, 3, 5]);
  assert.equal(r.counts.analystForPmRole, 2);
  assert.match(r.excluded[0].excludedReason, /Analyst, not a PM/);
});

test("an analyst job keeps analysts", function () {
  const r = applyJobFilters([cand(1, { title: "Epic Beaker Lead Analyst" })], { startMs: START, jobTitle: "Epic Beaker Analyst" });
  assert.equal(r.kept.length, 1);
});

test("an analyst job drops PMs and product people, keeps consultants", function () {
  const people = [
    cand(1, { title: "Senior Epic Consultant Hospital Billing" }),
    cand(2, { title: "Project Manager" }),
    cand(3, { title: "HB Analyst" }),
    cand(4, { title: "IT Manager Community Connect" }),
    cand(5, { title: "Epic Claims Analyst/PM/Manager" }),
  ];
  const r = applyJobFilters(people, { startMs: START, jobTitle: "HB Analyst" });
  assert.deepEqual(r.kept.map(c => c.id), [1, 3, 5]);
  assert.equal(r.counts.pmForAnalystRole, 2);
});

test("an old 'available since' date is flagged, not trusted", function () {
  const r = applyJobFilters([cand(1, { availMs: Date.UTC(2026, 4, 4) })], { startMs: START, nowMs: Date.UTC(2026, 11, 15) });
  assert.equal(r.kept.length, 1);
  assert.ok(r.kept[0].availabilityStale);
  assert.equal(r.counts.staleAvailability, 1);
});
