"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const w = require("./message-writer");
const JOB = { title: "Project Manager: Revenue Cycle", client: "Maine Health", description: "Mostly remote. Maybe $160-170" };
const good = async () => ({ role: "We have a 10-month Epic revenue cycle PM contract, mostly remote.", detail: "Your work on patient access stood out.", subject: "Epic revenue cycle PM contract" });

test("K65 people in Bullhorn or 1st-degree connections get no introduction; strangers do", async () => {
  for (const c of [{ firstName: "Liz", candidateId: 6145 }, { firstName: "Jesse", liDegree: 1 }]) {
    const m = await w.write(c, JOB, good);
    assert.match(m.body, /^Hi \w+!\n\nHope you're doing well\. We have/); assert.doesNotMatch(m.body, /Anura Connect/);
  }
  assert.match((await w.write({ firstName: "Sylvia", liDegree: 2 }, JOB, good)).body, /^Hi Sylvia,\n\nI'm with Anura Connect, a Madison, WI/);
});

test("K65 pay, the client's name and 'are you interested' never get into a draft", async () => {
  const m = await w.write({ firstName: "A" }, JOB, async () => ({ role: "We have a PM role at MaineHealth for $110.", detail: "Are you interested?", subject: "Maine Health PM" }));
  assert.doesNotMatch(m.body + m.subject, /\$|maine ?health|interested/i);
  assert.match(m.body, /We have a new contract role: Project Manager: Revenue Cycle\./);
  for (const s of ["With your background, I thought of you.", "You'd be a great fit.", "This is right up your alley."]) assert.equal(w.problem(s, ""), "pitches them the job", s);
  assert.equal(w.problem("I figured you'd know some great Epic PMs from your time at Providence.", "Maine Health"), null);
  assert.equal(w.problem("around 110 an hour", ""), "mentions pay");
  assert.equal(w.problem("about 20% travel, 10 months", "Maine Health"), null);
});

test("K65 with the AI down there is still a draft that asks who they know", async () => {
  const m = await w.write({ firstName: "Greg" }, JOB, async () => { throw new Error("down"); });
  assert.match(m.body, /Does anyone in your Epic network come to mind\?[\s\S]*referral bonus[\s\S]*Cheers,\nRachel$/);
});

test("K65 approving writes one draft into an empty slot only", async () => {
  const writes = [];
  const row = { id: 1, firstName: "Liz", reviewStatus: "approved", msgStatus: "none", msgDraft: "" };
  const db = { ready: true, getSourcingForJob: async () => [row], getOne: async () => ({ title: "PM", client_name: "X" }), query: async (q, v) => writes.push([q, v]) };
  const m = w.register(null, { db, ask: good, noTimer: true });
  await Promise.all([m.approved(328, 1), m.approved(328, 1)]);
  assert.equal(writes.length, 1); assert.match(writes[0][0], /COALESCE\(msg_draft,''\)=''/);
  row.msgDraft = "hers"; await m.approved(328, 1); assert.equal(writes.length, 1);
  row.msgDraft = ""; row.reviewStatus = "skipped"; await m.approved(328, 1); assert.equal(writes.length, 1);
});
