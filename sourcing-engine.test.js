"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("./sourcing-engine");

test("K60 Bella reads the title, Rachel's must-haves and the internal notes before the public posting", () => {
  const t = engine.jobText({ id: 328, title: "Project Manager: Revenue Cycle", client_name: "Maine Health", description: "<p>Epic RCM experience</p>", public_description: "<p>Epic Inpatient experience</p>" }, "PMP");
  const at = s => { const i = t.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at("Revenue Cycle") < at("PMP") && at("PMP") < at("Epic RCM") && at("Epic RCM") < at("Epic Inpatient"));
});

test("K60 a job with only a public posting still works, and an identical one isn't repeated", () => {
  assert.match(engine.jobText({ id: 1, title: "HB", public_description: "Resolute HB" }), /PUBLIC POSTING:\nResolute HB/);
  assert.equal(engine.jobText({ id: 1, title: "HB", description: "same", public_description: "same" }).match(/same/g).length, 1);
});

test("K59 a finished search says so when LinkedIn didn't work", () => {
  const r = { considered: 15, people: [{ band: "A" }], job: { app: "HB" }, stats: { linkedin: { read: 0, problem: "your Recruiter seat is open somewhere else" } } };
  assert.match(engine.doneNote(r), /^LinkedIn search didn't work, so these are Bullhorn people only: your Recruiter seat/);
  r.stats.linkedin.read = 12;
  assert.match(engine.doneNote(r), /^LinkedIn stopped after 12 profiles/);
  r.stats.linkedin.problem = "";
  assert.match(engine.doneNote(r), /^Kept 1 /);
  Object.assign(r.stats.linkedin, { found: 312, skipped: 240, read: 40, left: 32 });
  assert.match(engine.doneNote(r), /^LinkedIn: 312 found, 240 skipped from the blurb, 40 profiles read, 32 more worth reading\. Kept 1 /);
});
