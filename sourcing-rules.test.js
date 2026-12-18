"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { hardExclude } = require("./sourcing-rules");

test("credentialed is always out (Janay)", function () {
  assert.ok(hardExclude({ title: "Epic Applications Analyst HIM: Gallery & Hospital Billing", profileText: "Credentialed in Resolute Hospital Billing & HIM : Gallery" }));
  assert.ok(hardExclude({ currentRoles: [{ title: "Credentialed Trainer - Resolute HB" }] }));
});

test("trainers, ATE, go-live support and super users are out", function () {
  for (const t of ["Principal Trainer, Epic HB", "Epic ATE Consultant", "Go-Live Support Specialist", "Epic Super User"]) assert.ok(hardExclude({ title: t }), t);
});

test("certified build analysts stay in", function () {
  assert.strictEqual(hardExclude({ title: "Certified Epic Resolute HB Analyst", currentRoles: [{ title: "Epic HB/PB Analyst", company: "Northwell Health" }] }), null);
  assert.strictEqual(hardExclude({ title: "Hospital Billing Consultant", aiRead: { summary: "HB/PB analyst and CDM lead with real build and four go-lives." } }), null);
});

test("Epic certified only, judged from a full profile", function () {
  const pad = " Worked on Epic projects at a large health system with many details. ".repeat(6);
  assert.strictEqual(hardExclude({ profileText: "Epic Resolute HB analyst." + pad }), "no Epic certification on profile");
  assert.strictEqual(hardExclude({ profileText: "Certified in Epic Resolute Hospital Billing." + pad }), null);
  assert.strictEqual(hardExclude({ profileText: "Epic Certified - Resolute HB Administration" + pad }), null);
  assert.strictEqual(hardExclude({ title: "HB Analyst" }), null); // no full profile: can't judge here
});

test("K110 a word in the profile text isn't a title: analysts and PMs who trained super users or worked with trainers stay in", function () {
  const text = "Epic certified in Resolute HB. Project manager for a 14-hospital install. Trained 200 super users, worked with the principal trainers on curriculum and ran at-the-elbow support planning for go-live support staff. Train-the-trainer sessions.";
  assert.strictEqual(hardExclude({ title: "Epic Project Manager, PMP", profileText: text }), null);
  // Their own title still rules them out, and so does a credential they hold, wherever it is written.
  assert.ok(hardExclude({ title: "Principal Trainer", profileText: text }));
  assert.ok(hardExclude({ title: "Epic Analyst", profileText: "Credentialed in Resolute HB." }));
  assert.ok(hardExclude({ currentRoles: [{ title: "Epic Super User" }], profileText: text }));
});

test("K110 Bella's own notes about someone are not their title", function () {
  const pm = { cand_title: "Epic Revenue Cycle Project Manager, PMP", current_roles: [{ title: "Senior Project Manager", company: "Self-employed" }],
    ai_read: { summary: "Rev cycle PM, 12 go-lives. Was a principal trainer early in her career.", concerns: ["trainer history 2009-2011", "ran super user training"] } };
  assert.strictEqual(hardExclude(pm), null);
  assert.ok(hardExclude(Object.assign({}, pm, { current_roles: [{ title: "Epic Principal Trainer" }] })));
});
