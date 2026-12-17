"use strict";
// Runs the sourcing SQL on a real Postgres (CI sets CARD_TEST_DATABASE_URL). Each run gets its own database.
const test = require("node:test");
const assert = require("node:assert/strict");
const URL0 = process.env.CARD_TEST_DATABASE_URL;

test("K66 K69 sourcing SQL: Bullhorn match, team contact, 1st-degree saved, one message per job", { skip: !URL0 && "no test database" }, async () => {
  const { Pool } = require("pg");
  const name = "sourcing_test_" + process.pid, admin = new Pool({ connectionString: URL0, ssl: false });
  await admin.query("CREATE DATABASE " + name);
  const u = new URL(URL0); u.pathname = "/" + name;
  process.env.DATABASE_URL = u.toString(); process.env.DB_SSL = "false";
  const db = require("./db");
  db.init(); await db.createTables();
  try {
    const day = 864e5, q = db.query;
    await q("INSERT INTO jobs (id,title,client_name) VALUES (328,'PM Rev Cycle','Maine Health')");
    await q("INSERT INTO candidates (id,first_name,last_name,company_name,raw_json) VALUES (7,'Liz','Brown','Ellit Groups','{\"u\":\"https://www.linkedin.com/in/Liz-Brown-1/\"}'),(8,'Al','Burch','Z',NULL)");
    await q("INSERT INTO submissions (id,candidate_id,job_id,job_title,status,sending_user,date_added) VALUES (1,7,460,'Access Analyst','Candidate','Jen',$1),(2,7,461,'Old','Candidate','Jen',$2)", [Date.now() - day, Date.now() - 400 * day]);
    await q("INSERT INTO notes (id,person_id,action,commenting_person_name,date_added) VALUES (1,7,'Reached Out','Suzie',$1)", [Date.now() - 5 * day]);
    const people = [{ firstName: "Liz", lastName: "Brown", publicLinkedinUrl: "https://www.linkedin.com/in/liz-brown-1" }, { firstName: "Al", lastName: "Burch", company: "Q" }];
    await db.matchBullhornPeople(people);
    assert.equal(people[0].candidateId, 7); assert.equal(people[1].candidateId, undefined); assert.equal(people[1].maybeBullhorn, true);
    assert.deepEqual((await db.getSourcingOverlapContext(328, people)).teamTouches.map(t => t.what + "|" + t.by).sort(), ["Candidate|Jen", "Candidate|Jen", "Reached Out|Suzie"]); // however long ago

    await db.bulkAddSourcing(328, [{ firstName: "Liz", lastName: "Brown", candidateId: 7, liDegree: 1, overlapStatus: "clear" }, { firstName: "Ann", lastName: "Bee", overlapStatus: "clear" }], null, "Bella");
    const w = require("./message-writer").register(null, { db, noTimer: true, ask: async () => ({ role: "We have a PM contract.", subject: "Epic PM" }) });
    const liz = (await db.getSourcingForJob(328)).find(c => c.candidateId === 7);
    assert.equal(liz.liDegree, 1);
    await db.updateSourcingCandidate(liz.id, { reviewStatus: "approved", msgStatus: "approved" });
    await w.sweep();
    assert.equal((await w.saveJobMessage(328, { known: "Hey {firstName}" })).updated, 1);
    const now = (await db.getSourcingForJob(328)).find(c => c.candidateId === 7);
    assert.deepEqual([now.msgStatus, now.msgDraft], ["approved", "Hey Liz"]);
    assert.deepEqual((await db.getSourcingReviewSummary()).map(r => r.jobId), [328]);

    // Everyone seen is kept: skimmed or read, found again for another job without losing anything.
    const pdb = require("./people-db");
    await pdb.seen(db, [{ id: "a1", display_name: "Ann Bee", headline: "Epic PM 100%", location: "Maine", public_identifier: "ann-bee" }, { id: "a1", display_name: "Ann Bee", headline: "Epic PM 100%" }, { id: "b2", display_name: "Bo Cee", headline: "HB Analyst" }], 328);
    await pdb.seen(db, [{ id: "a1", display_name: "Ann Bee", headline: "" }], 460);
    await db.query("INSERT INTO li_profile_cache (li_id, data, facts) VALUES ('b2','{}',$1),('z9','{}',$2)", [JSON.stringify({ who: {}, facts: { mainApp: "Resolute HB", certifications: ["Resolute HB", "PB"] } }), JSON.stringify({ who: { firstName: "Zed", lastName: "Old" }, facts: { certifications: null } })]);
    const all = await pdb.search(db, "", 50);
    assert.equal(all.total, 3); assert.deepEqual(all.rows.map(r => r.name).sort(), ["Ann Bee", "Bo Cee", "Zed Old"]);
    const ann = (await pdb.search(db, "100% maine pm", 50)).rows[0];
    assert.deepEqual([ann.title, ann.jobs, ann.url], ["Epic PM 100%", [328, 460], "https://www.linkedin.com/in/ann-bee"]);
    assert.equal((await pdb.search(db, "resolute pb", 50)).rows[0].certs, "Resolute HB, PB");

    // Reply Desk: a closed conversation comes back when they write again, not when we see the same message twice.
    const rd = require("./reply-desk/store"); await rd.ensureSchema(db);
    const say = (text, opts) => rd.upsertThread(db, { source: "recruiter", threadId: "RECRUITER_1", name: "Liz Brown", messages: [{ sender: "Rachel Neill", text: "We have an Epic contract. Does anyone in your Epic network come to mind?", when: "2026-12-16T10:00:00Z" }, { sender: "Liz Brown", text, when: "2026-12-16T11:00:00Z" }] }, Object.assign({ ownerName: "Rachel Neill" }, opts));
    assert.equal(await say("Tell me more"), "needs_you");
    await rd.setClosed(db, (await db.getOne("SELECT id FROM reply_desk_threads WHERE thread_id='RECRUITER_1'")).id, true, "Rachel Neill");
    assert.equal(await say("Tell me more"), "closed"); assert.equal(await say("Still there?", { stayClosed: true }), "closed"); assert.equal(await say("Hello again"), "needs_you");
    await db.query("INSERT INTO client_contacts (id, first_name, last_name) VALUES (1,'Andrea','Hernandez')");
    const andrea = (o) => rd.upsertThread(db, { source: "linkedin", threadId: "CLASSIC_1", name: "Andrea Hernandez, MBA", messages: [{ sender: "Andrea Hernandez, MBA", text: "I'm contracted through Sep 2027", when: "2026-12-16T22:59:00Z" }] }, Object.assign({ ownerName: "Rachel Neill" }, o));
    assert.equal(await andrea({}), null); assert.equal(await andrea({ recruiting: true }), "needs_you"); // on a job list: shown, whatever else shares her name
    assert.equal((await db.getOne("SELECT closed FROM reply_desk_threads WHERE thread_id='RECRUITER_1'")).closed, false); assert.equal(await rd.lastChecked(db), null);

    // A note is never lost: it joins a waiting search, or lines up another behind the one running.
    const first = (await db.createSourcingRequest(328, "PMP", null)).request;
    assert.equal((await db.createSourcingRequest(328, "no clinical", null, true)).request.mustHaves, "PMP\nno clinical");
    await db.updateSourcingRequest(first.id, { status: "running" });
    const second = (await db.createSourcingRequest(328, "more senior", null, true)).request;
    assert.notEqual(second.id, first.id); assert.equal(second.status, "queued");
    assert.deepEqual((await require("./role-notes").forJob(db, 328)).notes.map(x => x.text), ["more senior", "PMP\nno clinical"]);
  } finally { // dropping with FORCE also closes db.js's own connections

    await admin.query("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)").catch(() => {});
    await admin.end();
  }
});
