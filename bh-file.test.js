"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { attach } = require("./bh-file");
const S = { restUrl: "https://r/", bhRestToken: "t&k" }, res = (s, b) => ({ ok: s < 300, status: s, text: async () => b || "", json: async () => JSON.parse(b || "{}") });

test("K94 sends the file the way Bullhorn documents", async () => {
  const calls = []; const out = await attach(S, "Candidate", 9, Buffer.from("PDF"), { name: "a.pdf", type: "Resume" }, async (u, o) => { calls.push([u, o]); return res(200, '{"fileId":178}'); });
  assert.equal(out.fileId, 178); assert.equal(calls.length, 1); assert.equal(calls[0][0], "https://r/file/Candidate/9?BhRestToken=t%26k"); assert.equal(calls[0][1].method, "PUT");
  const b = JSON.parse(calls[0][1].body); assert.deepEqual([b.fileType, b.type, b.name, Buffer.from(b.fileContent, "base64").toString()], ["SAMPLE", "Resume", "a.pdf", "PDF"]);
});
test("K94 refused: one try the other way, and it says why if both fail; a server error isn't retried", async () => {
  let n = 0; assert.equal((await attach(S, "Candidate", 9, Buffer.from("x"), { name: "a" }, async (u) => { n++; return /\/raw\?/.test(u) ? res(200, '{"fileId":5}') : res(400, "no"); })).fileId, 5); assert.equal(n, 2);
  await assert.rejects(attach(S, "Candidate", 9, Buffer.from("x"), {}, async () => res(400, "bad thing")), /Bullhorn file error \(400\): bad thing/);
  n = 0; await assert.rejects(attach(S, "Candidate", 9, Buffer.from("x"), {}, async () => { n++; return res(502, "gateway"); }), /502/); assert.equal(n, 1);
});
test("K94 nothing else in the dashboard uploads its own way", () => {
  assert.doesNotMatch(require("node:fs").readFileSync(require("node:path").join(__dirname, "server.js"), "utf8"), /BhResumeUpload|file\/Candidate\/[^\n]*method: "PUT"/);
});
