"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { applyJobFilters } = require("./smart-match-filter");

const START = Date.UTC(2027, 0, 4); // Jan 4, 2027
const DAY = 86400000;

function cand(id, extra) {
  return Object.assign({ id: id, status: "Active", availMs: null, matchFactors: [] }, extra);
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
