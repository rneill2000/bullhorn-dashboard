"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const who = require("./who");
const R = (id, first, last, o) => Object.assign({ id, job_id: 328, candidate_id: null, first_name: first, last_name: last, public_linkedin_url: "https://www.linkedin.com/in/" + id }, o);

test("K86 a reply finds its person despite credentials and nicknames, and prefers the job they were messaged for", () => {
  const t = [{ id: 1, name: "Richard O-Godson PMP MBA" }, { id: 2, name: "Hugo Moran", job_id: 457 }, { id: 3, name: "Nobody Here" }];
  const p = who.pick(t, [R("rg", "Richard", "O-Godson, PMP"), R("hm", "Hugo", "Moran", { job_id: 460 }), R("hm", "Hugo", "Moran", { job_id: 457 })]);
  assert.equal(p.get(1).id, "rg"); assert.equal(p.get(2).job_id, 457); assert.equal(p.has(3), false);
});
test("K86 two people with the same name: nothing is better than the wrong background", () => {
  assert.equal(who.pick([{ id: 1, name: "Ann Lee" }], [R("a1", "Ann", "Lee"), R("a2", "Ann", "Lee")]).size, 0);
  const p = who.pick([{ id: 1, name: "Ann Lee", candidate_id: 7 }], [R("a1", "Ann", "Lee", { candidate_id: 7 }), R("a2", "Ann", "Lee", { candidate_id: 8 })]);
  assert.equal(p.get(1).id, "a1");
});
test("K86 the reply card shows it on both pages, and a profile can't run code", () => {
  const el = () => ({ style: {}, appendChild() {} });
  const ctx = { window: {}, document: { createElement: el, head: el(), getElementById: () => null, addEventListener() {} }, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/review-ui.js"), "utf8"), ctx);
  const out = ctx.window.RV.about({ jobId: 328, jobTitle: "PM: Revenue Cycle", client: "Maine Health", title: "Senior PM", company: "Penn", liDegree: 1, certs: "Revenue Integrity", msgStatus: "sent", msgSentAt: "2026-12-16T22:56:00Z", aiRead: { summary: "<img src=x>", history: [{ title: "PM", company: "CHOP", from: "2022", to: "2024" }] } });
  assert.match(out, /Senior PM, Penn/); assert.match(out, /PM: Revenue Cycle, Maine Health \(#328\)/); assert.match(out, /Your 1st connection[\s\S]*Not in Bullhorn[\s\S]*Messaged for this job/); assert.match(out, /2022–2024<\/span><div>PM<i>CHOP/); assert.doesNotMatch(out, /<img/);
  assert.equal(ctx.window.RV.about(null), "");
  for (const f of ["today.js", "reply-desk-ui.js"]) assert.match(fs.readFileSync(path.join(__dirname, "../public", f), "utf8"), /RV\.about\(t\.person\)/);
});
