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
