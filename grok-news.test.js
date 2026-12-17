"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
test("K92 Grok can report what it heard, but not act on it", () => {
  const key = fs.readFileSync(path.join(__dirname, "grok-key.js"), "utf8"), list = key.slice(key.indexOf("const ALLOWED"), key.indexOf("];"));
  const rules = Function(list + "]; return ALLOWED;")(), may = (m, u) => rules.some(r => r[0] === m && r[1].test(u));
  assert.ok(may("POST", "/api/agent/job-news")); assert.ok(may("GET", "/api/agent/jobs"));
  for (const u of ["/api/agent/job-news/3/used", "/api/sourcing/328/feedback", "/api/sourcing/328/send", "/api/agent/tasks/3/approve"]) assert.equal(may("POST", u), false, u);
});
