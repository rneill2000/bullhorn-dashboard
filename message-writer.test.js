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

function fakeDb(rows) {
  const saved = {}, writes = [];
  return { saved, writes, ready: true, getSourcingForJob: async () => rows,
    getAll: async () => [], // no team notes on this job
    getOne: async (q, v) => /job_messages/.test(q) ? saved[v[0]] || null : /engine_settings/.test(q) ? null : { id: 328, title: "PM: Revenue Cycle", client_name: "Maine Health", description: "" },
    query: async (q, v) => {
      if (/INSERT INTO job_messages|UPDATE job_messages/.test(q)) saved[v[0]] = { subject: v[1], fresh: v[2], known: v[3] };
      if (/UPDATE sourcing_candidates/.test(q)) { writes.push([q, v]); return { rowCount: 1 }; }
      return { rowCount: 0 };
    } };
}
test("K66 one message per job: written once, each person gets their own first name and the right opening", async () => {
  const rows = [{ id: 1, firstName: "LeeClois RD.", reviewStatus: "approved", msgStatus: "approved", msgDraft: "" }, { id: 2, firstName: "LIZ", candidateId: 9, reviewStatus: "approved", msgStatus: "none", msgDraft: "" }];
  const db = fakeDb(rows); let asked = 0;
  const m = w.register(null, { db, ask: async () => { asked++; return good(); }, noTimer: true });
  await Promise.all([m.approved(328, 1), m.approved(328, 1), m.approved(328, 2)]);
  assert.equal(asked, 1); assert.equal(db.writes.length, 2);
  const body = id => db.writes.find(x => x[1][0] === id)[1][1];
  assert.match(body(1), /^Hi LeeClois,\n\nI'm with Anura Connect/); assert.match(body(2), /^Hi Liz!\n\nHope/);
  assert.doesNotMatch(body(1) + body(2), /\{|stood out/);
  assert.match(db.writes[0][0], /COALESCE\(msg_draft,''\)=''/); assert.match(db.writes[0][0], /WHEN msg_status='approved' THEN 'approved'/);
  rows[0].msgDraft = "hers"; await m.approved(328, 1); rows[1].reviewStatus = "skipped"; await m.approved(328, 2);
  assert.equal(db.writes.length, 2);
});

test("K66 changing the job's message updates people waiting to go, never one she edited or one already sent", async () => {
  const rows = [], db = fakeDb(rows), m = w.register(null, { db, ask: good, noTimer: true });
  const t = await m.jobMessage(328), draft = w.render(t, { firstName: "Ann" }).body;
  rows.push({ id: 1, firstName: "Ann", msgStatus: "approved", msgDraft: draft }, { id: 2, firstName: "Ann", msgStatus: "approved", msgDraft: "edited" }, { id: 3, firstName: "Ann", msgStatus: "sent", msgDraft: draft });
  const r = await m.saveJobMessage(328, { fresh: "Hello {First Name}, who do you know? $&" });
  assert.equal(r.updated, 1); assert.deepEqual(db.writes[0][1].slice(0, 2), [1, "Hello Ann, who do you know? $&"]);
  assert.equal(r.known, t.known);
  assert.equal(w.firstName({ firstName: "" }), "there");
});

test("K114 the first message is written from the whole job: fields, team notes and Bella's read, never the client's name", async () => {
  let seen = "";
  const db = { ready: true, getSourcingForJob: async () => [],
    getAll: async (q) => /FROM notes/.test(q) ? [{ action: "Client Call", comments_text: "Amy at Overlake wants Pacific hours", date_added: Date.UTC(2026, 11, 17), commenting_person_name: "Peter" }] : [],
    getOne: async (q) => /job_messages/.test(q) ? null : /engine_settings/.test(q) ? { v: JSON.stringify({ mustHave: ["MyChart build as main work"], keyPoints: ["System-guided scheduling"] }) }
      : { id: 463, title: "MyChart Analyst", client_name: "Overlake Medical Center", description: "<p>Scheduling project</p>", public_description: "Copied posting", start_date: Date.UTC(2027, 0, 4, 12), on_site: "Remote", address_city: "Bellevue" },
    query: async () => ({ rowCount: 0 }) };
  const m = w.register(null, { db, ask: async (user) => { seen = user; return good(); }, noTimer: true });
  await m.jobMessage(463);
  assert.match(seen, /JOB FIELDS:[\s\S]*Start: 2027-01-04/); assert.match(seen, /Onsite or remote: Remote/);
  assert.match(seen, /WHAT OUR TEAM WROTE[\s\S]*wants Pacific hours/);
  assert.match(seen, /Must-haves: MyChart build as main work/);
  assert.match(seen, /PUBLIC POSTING:\nCopied posting/);
  assert.match(seen, /JOB #463: MyChart Analyst for a client/); assert.doesNotMatch(seen, /Overlake Medical Center|Bellevue/);
});
