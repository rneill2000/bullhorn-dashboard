"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("./blurb-triage");
const { clientConflict } = require("./client-match");

test("K63 blurb text keeps what a recruiter reads and drops ids, links and pictures", () => {
  const t = b.blurbText({ id: "ACo123", headline: "Epic Project Manager", profile_url: "https://x", profile_picture_url: "https://y", current_positions: [{ role: "PM", company: "Tegria", company_id: "9" }] });
  assert.match(t, /headline: Epic Project Manager/); assert.match(t, /company: Tegria/);
  assert.doesNotMatch(t, /ACo123|https|company_id/);
});

test("K63 clear nos are skipped without opening the profile", () => {
  const ctx = { clients: ["Temple Health"], clientConflict, onList: new Set(["nathan guest"]) };
  const out = p => b.rulesOut(p, ctx);
  assert.equal(out({ first_name: "Nathan", last_name: "Guest", headline: "PM" }), "already on this list");
  assert.match(out({ headline: "Epic Credentialed Trainer" }), /credentialed/);
  assert.equal(out({ headline: "PM", current_positions: [{ role: "Project Manager", company: "Epic" }] }), "works at Epic now");
  assert.equal(out({ headline: "PM", current_positions: [{ role: "Project Manager", company: "Temple Health" }] }), "works at a current client");
  // past roles and thin blurbs are not reasons
  assert.equal(out({ headline: "Epic PM", work_experience: [{ title: "Project Manager", company: "Epic", end: "2023" }] }), null);
  assert.equal(out({ headline: "Consultant" }), null);
});

test("K63 best blurbs first, clear nos out, and anyone the skim missed stays in", async () => {
  const people = [{ headline: "a" }, { headline: "b" }, { headline: "c" }, { headline: "d" }];
  const r = await b.triage(people, { title: "PM", role: "pm", app: "HB" }, async () => ({ data: { people: [{ n: 1, open: true, score: 55 }, { n: 2, open: false, why: "pharmacist" }, { n: 3, open: true, score: 90 }] } }));
  assert.deepEqual(r.open.map(x => x.p.headline), ["c", "a", "d"]);
  assert.deepEqual(r.skipped.map(x => x.p.headline), ["b"]);
  assert.equal(r.unjudged, 1);
});

test("K63 a failed skim skips nobody", async () => {
  const people = Array.from({ length: 60 }, (_, i) => ({ headline: "p" + i }));
  let calls = 0;
  const r = await b.triage(people, { title: "PM" }, async () => { calls++; throw new Error("down"); });
  assert.equal(r.open.length, 60); assert.equal(r.skipped.length, 0); assert.equal(calls, 3);
});

test("K74 people who already work at Anura or Carex never come back as candidates", () => {
  const at = (c) => require("./blurb-triage").rulesOut({ display_name: "A B", headline: "Program Manager", work_experience: [{ job_title: "PM", company: { name: c } }] }, {});
  assert.equal(at("Anura Connect"), "already works with us"); assert.equal(at("Carex Consulting Group"), "already works with us"); assert.equal(at("Nordic"), null);
});
