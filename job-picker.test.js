"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname, "public/job-picker.js"), "utf8"), ctx);
const JP = ctx.window.JP;
const jobs = [
  { id: 402, title: "Epic Phoenix Analyst", client: "Memorial Hermann", priority: "", daysOpen: 70 },
  { id: 328, title: "Project Manager: Revenue Cycle", client: "Maine Health", priority: "Hot", daysOpen: 110 },
  { id: 400, title: "Extension - HIM Analyst", client: "X", priority: "Urgent", daysOpen: 1 },
  { id: 460, title: "Epic Access Analyst", client: "BILH", priority: "Urgent", daysOpen: 1 },
  { id: 457, title: "HB Analyst", client: "ChristianaCare", priority: "Warm", daysOpen: 5 },
];

test("K61 the job list shows every open role once, urgent first, with what Bella is doing", () => {
  const r = JP.merge(jobs, [{ job_id: 460, to_review: 11, total: 14 }, { job_id: 457, to_review: 0, total: 102 }], [{ jobId: 328 }]);
  assert.equal(r.map(x => x.id + ":" + x.state).join(" "), "460:review 328:working 457:started 402:new");
});

test("K61 jobs are found by title, client or number", () => {
  const r = JP.merge(jobs, [], []);
  const ids = q => JP.filter(r, q).map(x => x.id).join();
  assert.equal(ids("maine rev"), "328"); assert.equal(ids("#402"), "402"); assert.equal(ids("zzz"), "");
});
