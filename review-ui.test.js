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
