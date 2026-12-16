"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/reply-desk-ui.js"), "utf8"), ctx);
const url = ctx.window.rdThreadUrl;

test("K57 Open in LinkedIn drops Unipile's inbox tag", function () {
  assert.equal(url({ source: "linkedin", thread_id: "CLASSIC_2-abc==" }), "https://www.linkedin.com/messaging/thread/2-abc%3D%3D/");
  assert.equal(url({ source: "linkedin", thread_id: "2-abc==" }), "https://www.linkedin.com/messaging/thread/2-abc%3D%3D/");
});

test("K57 Recruiter chats open the Recruiter inbox", function () {
  const inbox = "https://www.linkedin.com/talent/inbox";
  assert.equal(url({ source: "linkedin", thread_id: "RECRUITER_2-abc==" }), inbox);
  assert.equal(url({ source: "recruiter", thread_id: "urn:li:ts_msg_conversation:2-abc==" }), inbox);
});
