"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const el = () => ({ style: {}, appendChild() {}, textContent: "" });
const ctx = { window: {}, document: { createElement: el, head: el(), getElementById: () => null, addEventListener() {} }, setTimeout, clearTimeout };
vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname, "public/review-ui.js"), "utf8"), ctx);
const RV = ctx.window.RV;

test("K64 the description keeps its lines and bullets, and nothing in it runs", () => {
  const out = RV.jobDescription({ description: "<p>Epic RCM &amp; billing</p><ul><li>5+ years</li></ul><script>alert(1)</script><img src=x onerror=alert(1)>&lt;b&gt;" });
  assert.match(out, /Epic RCM &amp; billing\n/); assert.match(out, /• 5\+ years/);
  assert.doesNotMatch(out, /<script|<img|<b>(?!The public)/);
});

test("K64 a public posting that differs is called out; the same one isn't repeated; none shows nothing", () => {
  assert.match(RV.jobDescription({ description: "Epic RCM", publicDescription: "Epic Inpatient" }), /public posting says something different[\s\S]*Epic Inpatient/);
  assert.doesNotMatch(RV.jobDescription({ description: "<p>Same</p>", publicDescription: "Same" }), /different/);
  assert.equal(RV.jobDescription({}), "");
});

const P = (o) => RV.pile(Object.assign({ overlap: { status: "clear" }, reviewStatus: "pending", msgStatus: "none" }, o));
test("K66 everyone is in one pile, and only people who need Rachel are in front of her", () => {
  assert.equal(P({}), "deck");
  assert.equal(P({ overlap: { status: "team_touched" } }), "deck");
  assert.equal(P({ overlap: { status: "unchecked" } }), "checking");
  assert.equal(P({ overlap: { status: "client" } }), "skipped");
  assert.equal(P({ overlap: { status: "on_job" }, reviewStatus: "approved" }), "skipped");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "approved" }), "ready");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "drafted", msgDraft: "x" }), "deck");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "sent" }), "sent");
});

test("K66 a possible client can't get a yes, and names and notes can't run code", () => {
  const c = { id: 1, name: "<img onerror=x>", firstName: "A", overlap: { status: "clear", clientFlag: "maybe", reasons: ["<script>"] }, msgDraft: "hi" };
  const out = RV.card(c);
  assert.doesNotMatch(out, /RV\.yes|<img|<script>/); assert.match(out, /Not a client/);
  c.overlap = { status: "clear" }; assert.match(RV.card(c), /RV\.yes\(1\)/);
  assert.match(RV.card({ id: 2, name: "B", overlap: { status: "clear" } }), /disabled>Writing the message/);
});
