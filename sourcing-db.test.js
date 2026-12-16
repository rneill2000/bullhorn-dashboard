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
    assert.deepEqual((await db.getSourcingOverlapContext(328, people)).teamTouches.map(t => t.what + "|" + t.by).sort(), ["Candidate|Jen", "Reached Out|Suzie"]);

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
  } finally { // dropping with FORCE also closes db.js's own connections

    await admin.query("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)").catch(() => {});
    await admin.end();
  }
});
