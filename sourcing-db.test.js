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

    // K86 the person behind a reply, with work history from the saved profile when the list has none.
    await db.bulkAddSourcing(328, [{ firstName: "Rich", lastName: "Godson", title: "Senior PM", company: "Penn", overlapStatus: "clear", liDegree: 1, publicLinkedinUrl: "https://www.linkedin.com/in/rich-godson/", aiRead: { summary: "Rev cycle PM" } }], null, "Bella");
    await q("INSERT INTO li_profile_cache (li_id, data) VALUES ('rg1', $1)", [JSON.stringify({ public_identifier: "rich-godson", specifics: { experience: [{ title: "PM", company: "CHOP", start: "2022-01", end: "2024-01" }] } })]);
    const rich = (await require("./reply-desk/who").forThreads(db, [{ id: 9, name: "Rich Godson, PMP", candidate_id: null, job_id: null }])).get(9);
    assert.deepEqual([rich.title, rich.client, rich.aiRead.summary, rich.aiRead.history.map(h => h.from + h.company)], ["Senior PM", "Maine Health", "Rev cycle PM", ["2022CHOP"]]);

    // K87 a client filed under its parent's name, and one only Rachel knew about.
    await q("INSERT INTO clients (id,name,status) VALUES (9,'Abbott','Active Account'),(10,'Old Co','Archive')");
    await q("INSERT INTO opportunities (id,title,status,client_id,client_name) VALUES (394,'Exact Sciences MSA 2025','Executed',9,'Abbott'),(395,'Former Friends MSA 2020','Executed',10,'Old Co')");
    await db.bulkAddSourcing(328, [{ firstName: "Nat", lastName: "Zed", company: "Secret Client Org", overlapStatus: "clear" }], null, "Bella");
    const nat = (await db.getSourcingForJob(328)).find(c => c.firstName === "Nat"), names = async () => (await db.getCurrentClients()).map(c => c.name + (c.of ? "=" + c.of : ""));
    assert.ok((await names()).includes("Exact Sciences=Abbott")); assert.ok(!(await names()).some(n => /Former Friends/.test(n)));
    await db.setWorksForClient(nat.id, true); assert.ok((await names()).includes("Secret Client Org"));
    const ov = require("./sourcing-overlap"); assert.equal(ov.overlapFor(nat, await db.getSourcingOverlapContext(328, [nat])).status, "client");
    await db.setWorksForClient(nat.id, false); assert.ok(!(await names()).includes("Secret Client Org"));

    // K88 K89 outreach and replies land in Bullhorn once each.
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM reply_desk_threads");
    const row = (f, l, o) => Object.assign({ firstName: f, lastName: l, source: "linkedin", overlapStatus: "clear", title: "Epic PM", publicLinkedinUrl: "https://www.linkedin.com/in/" + f.toLowerCase() }, o);
    await db.bulkAddSourcing(328, [row("Eve", "Newby"), row("Gus", "Twin"), row("Hal", "Known", { candidateId: 8 }), row("Ida", "Handy", { candidateId: 77 }), row("Jo", "Slow"), row("Kim", "S.")], null, "Bella");
    await q("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS msg_chat_id TEXT");
    await q("UPDATE sourcing_candidates SET msg_status='sent', msg_draft='Hi there, who do you know?', msg_sent_at=NOW() - INTERVAL '3 hours', msg_chat_id='CLASSIC_' || first_name");
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    const talk = [{ sender: "Rachel Neill", text: "Hi there, who do you know?", when: ago(180) }, { sender: "Eve Newby, PMP", text: "I'm interested. eve@x.co or 608-555-0101", when: ago(60) }];
    const eve = () => rd.upsertThread(db, { source: "linkedin", threadId: "CLASSIC_Eve", name: "Eve Newby, PMP", messages: talk }, { ownerName: "Rachel Neill", recruiting: true });
    await eve(); await eve(); await rd.addOurs(db, "CLASSIC_Eve", "Rachel Neill", "Great, talk soon", ago(59));
    assert.equal((await q("SELECT COUNT(*)::int n FROM reply_desk_messages")).rows[0].n, 3, "seen twice, kept once");
    await q("CREATE TABLE IF NOT EXISTS reply_bot_log (chat_id TEXT, draft TEXT, action TEXT, created_at TIMESTAMPTZ DEFAULT NOW())");
    await q("INSERT INTO reply_bot_log (chat_id,draft,action,created_at) VALUES ('CLASSIC_Eve','Do you have a resume?','sent_by_rachel',$1),('CLASSIC_Eve','Great, talk soon','sent_by_rachel',$1),('CLASSIC_Eve','never sent','drafted',$1)", [ago(30)]);
    const wrote = []; let nextId = 5000;
    const bl = require("./bullhorn-log").register(null, { db, noTimer: true, sleep: async () => {},
      read: async (p, o) => /\/notes$/.test(p) ? { data: /\/77\//.test(p) ? [{ id: 900, action: "LinkedIn Note", dateAdded: Date.now() - 3 * 36e5, commentingPerson: { id: 7 } }] : [] } : /^entity/.test(p) ? { data: { id: 5000, email: "", phone: "", mobile: "" } } : { data: /Twin/i.test(o.query) && /Candidate/.test(p) ? [{ id: 44, firstName: "Gus", lastName: "Twin", occupation: "Chef" }] : [] },
      write: async (p, body, m) => { wrote.push([m, p, body]); if (p === "entity/Note" && body.personReference.id === 8) throw new Error("socket hang up"); return { changedEntityId: nextId++ }; } });
    const dryRun = await bl.run({ dry: true, limit: 50 }); assert.equal(wrote.length, 0, "a preview writes nothing"); assert.equal((await q("SELECT COUNT(*)::int n FROM bh_log")).rows[0].n, 0);
    assert.deepEqual([dryRun.created >= 2, dryRun.asks], [true, 2]);
    const live = await bl.run({ limit: 50 });
    assert.deepEqual([live.created, live.asks, live.already, live.failed], [2, 2, 1, 1]);
    assert.ok(!wrote.some(w => w[2].firstName === "Kim"), "no record for a hidden last name");
    const eveRec = wrote.find(w => w[1] === "entity/Candidate" && w[2].firstName === "Eve")[2]; assert.deepEqual([eveRec.email, eveRec.mobile], ["eve@x.co", "608-555-0101"]);
    const eveId = (await db.getOne("SELECT candidate_id FROM sourcing_candidates WHERE first_name='Eve'")).candidate_id, eveNotes = wrote.filter(w => w[1] === "entity/Note" && w[2].personReference.id === eveId).map(w => w[2]);
    assert.equal(eveNotes.length, 2); assert.match(eveNotes[0].comments, /Rachel messaged them on LinkedIn about #328[\s\S]*who do you know/); assert.equal(eveNotes[0].commentingPerson.id, 12);
    assert.match(eveNotes[1].comments, /Eve, [\s\S]*I'm interested[\s\S]*Rachel, [\s\S]*Great, talk soon[\s\S]*Do you have a resume/); assert.doesNotMatch(eveNotes[1].comments, /who do you know|never sent/);
    assert.ok(wrote.some(w => /\/jobOrders\/328$/.test(w[1])));
    const n1 = wrote.length; await bl.run({ limit: 50 }); assert.equal(wrote.length, n1, "nothing is written twice, not even the one that may have gone in");
    assert.deepEqual((await bl.asks()).map(x => [x.name, (x.choices[0] || {}).id]).sort(), [["Gus Twin", 44], ["Kim S.", undefined]]);
    const gus = (await bl.asks()).find(x => x.choices.length).key;
    assert.equal(await bl.answer(gus, 999), false); assert.equal(await bl.answer(gus, 0), true);
    await bl.run({ limit: 50 }); assert.ok(wrote.slice(n1).some(w => w[1] === "entity/Candidate" && w[2].firstName === "Gus"));
    // K95 "not until March" goes on their record once, with a note in their words, and shows under Coming free.
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), av = require("./availability");
    await rd.upsertThread(db, { source: "linkedin", threadId: "CLASSIC_Eve", name: "Eve Newby, PMP", messages: talk.concat([{ sender: "Eve Newby, PMP", text: "One thing: I'm not available until next month.", when: ago(5) }]) }, { ownerName: "Rachel Neill", recruiting: true });
    let reads = 0; const bl2 = require("./bullhorn-log").register(null, { db, noTimer: true, sleep: async () => {},
      free: async (msgs) => { reads++; assert.ok(msgs.some(m => !m.ours && /not available until/.test(m.text))); return { date: soon, said: "I'm not available until next month", openNow: false }; },
      read: async (p) => /\/notes$/.test(p) ? { data: [] } : /^entity/.test(p) ? { data: { id: 1, email: "x", phone: "x", mobile: "x", dateAvailable: Date.parse("2026-06-01T12:00:00Z") } } : { data: [] },
      write: async (p, body, m) => { wrote.push([m, p, body]); return { changedEntityId: nextId++ }; } });
    const n2 = wrote.length, dryFree = await bl2.run({ dry: true, limit: 50 });
    assert.deepEqual([dryFree.free, dryFree.freeNames[0], wrote.length], [1, "Eve Newby: " + av.label(soon), n2], "a preview says who and when, and writes nothing");
    const liveFree = await bl2.run({ limit: 50 }); assert.equal(liveFree.free, 1);
    const freeWrites = wrote.slice(n2).filter(w => w[2].dateAvailable || /Available from/.test(w[2].comments || ""));
    assert.deepEqual([freeWrites[0][0], freeWrites[0][1], freeWrites[0][2].dateAvailable], ["POST", "entity/Candidate/" + eveId, av.ms(soon)]);
    assert.match(freeWrites[1][2].comments, new RegExp("<b>Available from " + av.label(soon) + "</b>[\\s\\S]*not available until next month[\\s\\S]*#328[\\s\\S]*record said June 1, 2026 before")); assert.equal(freeWrites[1][2].personReference.id, eveId);
    const n3 = wrote.length, r3 = reads; await bl2.run({ limit: 50 }); await bl2.run({ limit: 50 }); assert.deepEqual([wrote.length, reads], [n3, r3], "read once, written once");
    assert.deepEqual((await bl2.freeSoon()).map(x => [x.candidateId, x.date, x.said, x.jobId]), [[eveId, soon, "I'm not available until next month", 328]]);
    await q("DELETE FROM sourcing_candidates"); await q("UPDATE jobs SET title=title");

    // K97 an Urgent job that is Accepting Candidates starts by itself however old it is; closed, covered, on hold or only hot does not.
    const longAgo = Date.now() - 40 * 864e5, urgent = require("./auto-start")({ get() {} }, { db, noTimer: true });
    await q("DELETE FROM sourcing_requests"); await q("DELETE FROM sourcing_candidates");
    await q("INSERT INTO jobs (id,title,status,type,is_open,date_added) VALUES (711,'Old urgent architect','Accepting Candidates',1,true,$1),(712,'Urgent but covered','Covered',1,true,$1),(713,'Urgent but closed','Closed',1,false,$1),(714,'Hot one','Accepting Candidates',2,true,$1),(715,'Urgent on hold','On Hold',1,true,$1),(716,'Second urgent','Accepting Candidates',1,true,$2)", [longAgo, longAgo + 864e5]);
    assert.equal(await urgent.tick(), 711); assert.equal(await urgent.tick(), null, "one at a time");
    await q("UPDATE sourcing_requests SET status='done', finished_at=NOW()"); assert.equal(await urgent.tick(), 716); await q("UPDATE sourcing_requests SET status='done', finished_at=NOW()"); assert.equal(await urgent.tick(), null);
    assert.deepEqual((await db.getAll("SELECT job_id FROM sourcing_requests ORDER BY job_id")).map(r => r.job_id), [711, 716]);
    await q("DELETE FROM sourcing_requests"); await q("DELETE FROM jobs WHERE id BETWEEN 711 AND 716");

    // K91 keeps looking for urgent and hot jobs, and stops when they're covered.
    const starter = require("./auto-start"), auto = starter({ get() {} }, { db, noTimer: true }), noon = Date.parse("2026-12-17T18:00:00Z");
    await q("DELETE FROM sourcing_requests"); await q("DELETE FROM sourcing_candidates");
    await q("INSERT INTO jobs (id,title,status,type,is_open) VALUES (701,'Urgent PM','Accepting Candidates',1,true),(702,'Hot Analyst','Accepting Candidates',2,true),(703,'Covered PM','Covered',1,true),(704,'SAMPLE job','Accepting Candidates',1,true),(705,'Cold one','Accepting Candidates',4,true)");
    await q("INSERT INTO sourcing_requests (job_id,status,finished_at) SELECT id,'done',NOW() - INTERVAL '6 hours' FROM jobs WHERE id BETWEEN 701 AND 705");
    assert.equal(await auto.again(Date.parse("2026-12-17T08:00:00Z")), null, "not at 2am"); assert.equal(await auto.again(noon), 701); assert.equal(await auto.again(noon), null, "one at a time");
    assert.equal((await db.getOne("SELECT requested_by FROM sourcing_requests WHERE status='queued'")).requested_by, starter.AGAIN);
    await q("UPDATE sourcing_requests SET status='done', finished_at=NOW() WHERE status='queued'"); assert.equal(await auto.again(noon), null, "hot waits a day");
    await q("UPDATE sourcing_requests SET finished_at=NOW() - INTERVAL '21 hours'"); await q("UPDATE jobs SET status='Covered' WHERE id=701"); assert.equal(await auto.again(noon), 702);
    await q("UPDATE sourcing_requests SET status='done', finished_at=NOW() - INTERVAL '21 hours'"); await db.bulkAddSourcing(702, Array.from({ length: 20 }, (_, i) => ({ firstName: "P" + i, lastName: "Waiting" + i, overlapStatus: "clear" })), null, "Bella"); assert.equal(await auto.again(noon), null, "enough to review");
    await pdb.decide(db, ["a1"], 701); await pdb.decide(db, ["a1"], 701); assert.deepEqual([...(await pdb.decidedFor(db, 701))], ["a1"]); assert.equal((await pdb.decidedFor(db, 702)).size, 0);
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM sourcing_requests");

    // K92 news about a job: kept once, waiting for Rachel, and only for a real job.
    const routes = {}, fake = { get: (p, f) => { routes["GET " + p] = f; }, post: (p, f) => { routes["POST " + p] = f; } };
    require("./agent-queue")(fake, { db });
    const hit = (r, o) => new Promise(done => { const res = { code: 200, status(c) { this.code = c; return this; }, json(v) { done(Object.assign({ code: this.code }, v)); } }; routes[r](Object.assign({ body: {}, params: {} }, o), res); });
    const said = { jobId: 328, kind: "rejection", text: "Benett was too much of an analyst. They want a formal PM.", who: "Melissa" };
    const n1st = await hit("POST /api/agent/job-news", { body: said }); assert.ok(n1st.id); assert.equal((await hit("POST /api/agent/job-news", { body: said })).existing, true);
    assert.equal((await hit("POST /api/agent/job-news", { body: { jobId: 999999, kind: "update", text: "x" } })).code, 500); assert.equal((await hit("POST /api/agent/job-news", { body: { jobId: 328, kind: "hack", text: "x" } })).code, 400);
    assert.deepEqual((await hit("GET /api/agent/job-news")).news.map(x => [x.job_id, x.who, x.client_name]), [[328, "Melissa", "Maine Health"]]);
    assert.equal((await hit("POST /api/agent/job-news/:id/:what(used|ignored)", { params: { id: n1st.id, what: "used" } })).ok, true); assert.equal((await hit("GET /api/agent/job-news")).news.length, 0);

    // K100 never reach out to a DNU: their own record, a same-name record, however the status is worded; Grok's tasks too.
    const dnc = require("./do-not-contact");
    await q("INSERT INTO candidates (id,first_name,last_name,status) VALUES (9001,'Ryne','Henderson','DNU'),(9002,'Pat','Lee','Active'),(9003,'Pat','Leeson, PMP','DNU - per client'),(9004,'Sam','Okafor PMP','Do Not Contact'),(9005,'Dana','Free','Active')");
    assert.deepEqual(await dnc.check(db, { candidateId: 9001 }), { status: "DNU", id: 9001, sure: true });
    assert.deepEqual(await dnc.check(db, { name: "Ryne Henderson, MBA" }), { status: "DNU", id: 9001, sure: false }, "no record linked: the name is enough to hold it");
    assert.equal(await dnc.check(db, { candidateId: 9002, firstName: "Pat", lastName: "Lee" }), null, "Lee is not Leeson");
    assert.equal((await dnc.check(db, { firstName: "Pat", lastName: "Leeson" })).status, "DNU - per client");
    assert.equal((await dnc.check(db, { candidateId: 9005, name: "Sam Okafor" })).id, 9004, "linked to one record, but a same-name record is DNU");
    assert.equal(await dnc.check(db, { name: "Kim S." }), null); assert.equal(await dnc.check(db, { candidateId: 9005, name: "Dana Free" }), null);
    await assert.rejects(dnc.check({ getOne: async () => { throw new Error("db down"); } }, { candidateId: 1 }), /db down/, "a failed check is an error, never a yes");
    assert.deepEqual([...(await dnc.names(db))].sort(), ["pat|leeson", "ryne|henderson", "sam|okafor"]);
    const queue = require("./agent-queue"); // registered above (K92); create() is on the module
    await q("DELETE FROM agent_tasks");
    await queue.create({ kind: "email", name: "Ryne Henderson", to: "ryne@x.co", subject: "Hi", body: "Hi Ryne" }); await queue.create({ kind: "text", name: "Dana Free", to: "608-555-0111", body: "Hi Dana" });
    await q("UPDATE agent_tasks SET status='pending'");
    const claimed = await hit("POST /api/agent/claim", { body: {} });
    assert.deepEqual(claimed.tasks.map(t => t.name), ["Dana Free"], "Grok is never handed a message to a DNU");
    assert.match((await db.getOne("SELECT status, result FROM agent_tasks WHERE name='Ryne Henderson'")).result, /marked DNU in Bullhorn/); assert.equal((await db.getOne("SELECT status FROM agent_tasks WHERE name='Ryne Henderson'")).status, "cancelled");

    // K95 a free date only goes on a record we're sure is theirs: never one matched by name alone.
    await q("DELETE FROM reply_desk_threads"); await q("DELETE FROM sourcing_candidates");
    await rd.upsertThread(db, { source: "linkedin", threadId: "CLASSIC_Dana", name: "Dana Free", messages: [{ sender: "Dana Free", text: "I'm not available until March.", when: new Date(Date.now() - 3600000).toISOString() }] }, { ownerName: "Rachel Neill", recruiting: true });
    await q("UPDATE reply_desk_threads SET candidate_id=9005 WHERE thread_id='CLASSIC_Dana'"); // what a name-only match looks like
    let asked = 0; const w3 = [], bl3 = require("./bullhorn-log").register(null, { db, noTimer: true, sleep: async () => {}, free: async () => { asked++; return { date: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10), said: "", openNow: false }; },
      read: async (p) => /\/notes$/.test(p) ? { data: [] } : /^entity/.test(p) ? { data: { id: 9005 } } : { data: [] }, write: async (p, b, m) => { w3.push([m, p, b]); return { changedEntityId: 1 }; } });
    await bl3.run({ limit: 50 }); assert.equal(w3.filter(w => w[2] && w[2].dateAvailable).length, 0, "nothing written to a name-only match"); assert.equal(asked, 0, "and the AI isn't asked");
    await db.bulkAddSourcing(328, [{ firstName: "Dana", lastName: "Free", source: "linkedin", overlapStatus: "clear", candidateId: 9005, publicLinkedinUrl: "https://www.linkedin.com/in/dana-free" }], null, "Bella");
    await bl3.run({ limit: 50 }); assert.equal(w3.filter(w => w[2] && w[2].dateAvailable).length, 1, "written once their job-list entry points at the record");
    await q("DELETE FROM reply_desk_threads"); await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM candidates WHERE id BETWEEN 9001 AND 9005");

    // K102 the network page: held for Rachel, added once, with the note, free date and resume on the right record.
    const nj = require("./network-join"), nw = [], njRoutes = {}, njApp = { get: (p, f) => { njRoutes["GET " + p] = f; }, post: (p, f) => { njRoutes["POST " + p] = f; } };
    let njPerson = { id: 7001, type: "Candidate" };
    const net = nj.register(njApp, { db, person: async (p) => { nw.push(["person", p]); return njPerson; }, read: async () => ({ data: { id: 7001, email: "old@x.co", phone: "", mobile: "" } }), write: async (p, b, m) => { nw.push([m, p, b]); return { changedEntityId: 1 }; }, upload: async (id, buf, name) => { nw.push(["upload", id, name, buf.length]); } });
    const njHit = (r, o) => new Promise(done => { const res = { code: 200, status(c) { this.code = c; return this; }, set() { return this; }, type() { return this; }, send(v) { done({ code: this.code, sent: v }); }, json(v) { done(Object.assign({ code: this.code }, v)); } }; njRoutes[r](Object.assign({ body: {}, params: {}, get: () => "9.9.9.9" }, o), res); });
    const form = (o) => Object.assign({ firstName: "Jordan", lastName: "Rivera", email: "jordan@email.com", phone: "608-555-0100", apps: ["Resolute HB"], certified: "Yes", role: "Analyst", free: "date", freeDate: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10), started: Date.now() - 60000, from: "reddit<script>" }, o);
    assert.equal((await njHit("POST /api/join", { body: form({ resume: { name: "cv.pdf", data: Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(300, 1)]).toString("base64") } }) })).ok, true);
    assert.equal((await njHit("POST /api/join", { body: form({ apps: ["Resolute HB", "Cadence"] }) })).ok, true, "sent again");
    assert.equal((await njHit("POST /api/join", { body: form({ website: "x", email: "bot@x.co" }) })).ok, true); assert.equal((await njHit("POST /api/join", { body: form({ email: "bad" }) })).code, 400);
    let listed = (await njHit("GET /api/network-signups")).signups;
    assert.deepEqual(listed.map(x => [x.email, x.apps.join("+"), x.resume_name, x.came_from, x.state]), [["jordan@email.com", "Resolute HB+Cadence", "Jordan Rivera Resume.pdf", "redditscript", "new"]], "one row for one person, the robot's isn't kept, and the resume survives the second send");
    assert.equal(nw.length, 0, "nothing reaches Bullhorn until Rachel taps");
    const added = await njHit("POST /api/network-signups/:id/add", { params: { id: listed[0].id } }); assert.deepEqual([added.ok, added.candidateId], [true, 7001]);
    const noteW = nw.find(w => w[1] === "entity/Note")[2], candW = nw.find(w => w[1] === "entity/Candidate/7001")[2];
    assert.match(noteW.comments, /Joined our network from the web page[\s\S]*Resolute HB, Cadence[\s\S]*Certified:<\/b> Yes/); assert.equal(noteW.personReference.id, 7001);
    assert.deepEqual(Object.keys(candW).sort(), ["dateAvailable", "mobile", "phone"], "their email was already on file, so it isn't overwritten"); assert.deepEqual(nw.find(w => w[0] === "upload").slice(0, 3), ["upload", 7001, "Jordan Rivera Resume.pdf"]);
    const n4 = nw.length; assert.equal((await njHit("POST /api/network-signups/:id/add", { params: { id: listed[0].id } })).code, 409); assert.equal(nw.length, n4, "added once");
    njPerson = null; await njHit("POST /api/join", { body: form({ email: "sam@x.co", firstName: "Sam", lastName: "Twin" }) }); listed = (await njHit("GET /api/network-signups")).signups.filter(x => x.state !== "added");
    assert.equal((await njHit("POST /api/network-signups/:id/add", { params: { id: listed[0].id } })).asked, true, "same name in Bullhorn: asked, not guessed");
    assert.equal((await njHit("POST /api/network-signups/:id/junk", { params: { id: listed[0].id } })).ok, true); assert.equal((await db.getOne("SELECT state, phone, resume FROM network_signups WHERE email='sam@x.co'")).state, "junk");
    void net;

    // K103 no LinkedIn link on someone in Bullhorn: the same words go by email, after Rachel reads them, and the list and Bullhorn hear about it.
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM agent_tasks"); await q("DELETE FROM bh_log");
    await q("INSERT INTO candidates (id,first_name,last_name,status,email,raw_json) VALUES (9101,'Marie','Bai','Active','marie@x.co',NULL),(9102,'No','Mail','Active','nomail@x.co','{\"massMailOptOut\":true}'),(9103,'Blank','Email','Active',NULL,NULL),(9104,'Dee','Enyu','DNU','dee@x.co',NULL),(9105,'Has','Link','Active','has@x.co',NULL)");
    await db.bulkAddSourcing(328, [["Marie", "Bai", 9101], ["No", "Mail", 9102], ["Blank", "Email", 9103], ["Dee", "Enyu", 9104], ["Has", "Link", 9105]].map(([f, l, id]) => ({ firstName: f, lastName: l, source: "bullhorn", candidateId: id, overlapStatus: "clear" })), null, "Bella");
    await q("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS msg_channel TEXT");
    await q("UPDATE sourcing_candidates SET review_status='approved', msg_status='failed', msg_draft='Hi ' || first_name || ', who do you know for this one?', msg_subject='Epic PM contract', msg_note='No LinkedIn link on file. Open their record to call or email.'");
    await q("UPDATE sourcing_candidates SET msg_note='LinkedIn wouldn''t send this one.' WHERE first_name='Has'");
    const ms = require("./message-sender").register(null, { db, noTimer: true, account: () => "acc", client: { call: async () => { throw new Error("LinkedIn must not be called"); } }, agent: () => require("./agent-queue") });
    const rowOf = async (f) => (await db.getSourcingForJob(328)).find(c => c.firstName === f);
    // K112 a message that went out another way (Rachel's own Outlook) can be marked sent by email, so it leaves "didn't send" and Bullhorn logs an Email.
    const viaOutlook = await rowOf("Has");
    await db.updateSourcingCandidate(viaOutlook.id, { msgStatus: "sent", msgChannel: "email", msgSentAt: "2026-12-18T00:15:00Z", msgNote: "Sent by email" });
    const viaOutlookRow = (await q("SELECT msg_status, msg_channel, msg_note FROM sourcing_candidates WHERE id=$1", [viaOutlook.id])).rows[0];
    assert.deepEqual([viaOutlookRow.msg_status, viaOutlookRow.msg_channel, viaOutlookRow.msg_note], ["sent", "email", "Sent by email"]);
    await q("UPDATE sourcing_candidates SET msg_status='failed', msg_channel=NULL, msg_sent_at=NULL, msg_note='LinkedIn wouldn''t send this one.' WHERE id=$1", [viaOutlook.id]);
    assert.match((await ms.emailInstead(328, (await rowOf("No")).id)).error, /do not email/); assert.match((await ms.emailInstead(328, (await rowOf("Blank")).id)).error, /No email on their Bullhorn record/);
    assert.match((await ms.emailInstead(328, (await rowOf("Dee")).id)).error, /Marked DNU in Bullhorn\. Not emailed/); assert.match((await ms.emailInstead(328, (await rowOf("Has")).id)).error, /can still go by LinkedIn/);
    const emailTask = await ms.emailInstead(328, (await rowOf("Marie")).id); assert.deepEqual([emailTask.ok, emailTask.to], [true, "marie@x.co"]);
    const waitingTask = await db.getOne("SELECT * FROM agent_tasks WHERE id=$1", [emailTask.taskId]);
    assert.deepEqual([waitingTask.status, waitingTask.kind, waitingTask.to_addr, waitingTask.subject, waitingTask.name], ["awaiting", "email", "marie@x.co", "Epic PM contract", "Marie Bai"], "it waits for Rachel; nothing is sent yet");
    assert.match(waitingTask.body, /^Hi Marie, who do you know for this one\?\n\nRachel Neill\nCarex \+ Anura Connect$/); assert.match((await rowOf("Marie")).msgNote, /Email to marie@x\.co is waiting for your OK on Today/);
    assert.equal((await ms.emailInstead(328, (await rowOf("Marie")).id)).error, "An email to them is already waiting for your OK on Today.", "asked twice: one email, not two"); assert.equal((await db.getOne("SELECT COUNT(*)::int n FROM agent_tasks")).n, 1);
    await db.bulkAddSourcing(460, [{ firstName: "Marie", lastName: "Bai", source: "bullhorn", candidateId: 9101, overlapStatus: "clear" }], null, "Bella");
    await q("UPDATE sourcing_candidates SET review_status='approved', msg_status='failed', msg_draft='Hi Marie, a second job', msg_note='No LinkedIn link on file. Open their record to call or email.' WHERE job_id=460");
    const otherJob = await ms.emailInstead(460, (await db.getSourcingForJob(460))[0].id);
    assert.equal(otherJob.error, "They already have an email waiting for your OK on Today about #328. Send that one first.", "on two jobs: one email at a time, and the second row isn't left saying it's waiting");
    assert.match((await db.getSourcingForJob(460))[0].msgNote, /^No LinkedIn link/); assert.equal((await db.getOne("SELECT COUNT(*)::int n FROM agent_tasks")).n, 1);
    await hit("POST /api/agent/tasks/:id/approve", { params: { id: emailTask.taskId }, body: {} }); const handed = await hit("POST /api/agent/claim", { body: {} }); assert.deepEqual(handed.tasks.map(t => t.to), ["marie@x.co"]);
    await hit("POST /api/agent/tasks/:id/done", { params: { id: emailTask.taskId }, body: { ok: true, result: "sent" } });
    const emailed = await db.getOne("SELECT msg_status, msg_channel, msg_note, msg_sent_at FROM sourcing_candidates WHERE first_name='Marie' AND job_id=328"); assert.deepEqual([emailed.msg_status, emailed.msg_channel, emailed.msg_note, !!emailed.msg_sent_at], ["sent", "email", "Sent by email", true]);
    const ew = [], bl4 = require("./bullhorn-log").register(null, { db, noTimer: true, sleep: async () => {}, read: async () => ({ data: [] }), write: async (p, b, m) => { ew.push([m, p, b]); return { changedEntityId: 1 }; } });
    await bl4.run({ limit: 50 }); const emailNote = ew.find(w => w[1] === "entity/Note")[2];
    assert.deepEqual([emailNote.action, emailNote.personReference.id], ["Email", 9101]); assert.match(emailNote.comments, /Rachel emailed them about #328[\s\S]*who do you know/); assert.doesNotMatch(emailNote.comments, /LinkedIn/);
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM agent_tasks"); await q("DELETE FROM candidates WHERE id BETWEEN 9101 AND 9105");

    // K93 a resume, from arriving to the recruiter's inbox.
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM reply_desk_threads"); await q("DELETE FROM submissions");
    await q("INSERT INTO corporate_users (id,name,email) VALUES (5326,'Jennifer Hemming','jennifer@anuraconnect.com'),(50,'Outside Person','x@elsewhere.com')");
    await q("INSERT INTO submissions (id,candidate_id,job_id,sending_user_id,date_added) VALUES (91,1,328,50,9),(92,2,328,50,9),(93,3,328,5326,9)");
    await db.bulkAddSourcing(328, [row("Ray", "Sume", { candidateId: 610 })], null, "Bella");
    for (const [c, n] of [["CLASSIC_ray", "Ray Sume, PMP"], ["CLASSIC_odd", "Tina Other"]]) await rd.upsertThread(db, { source: "linkedin", threadId: c, name: n, messages: [{ sender: n, text: "[Sent a file: cv.pdf]", when: ago(5) }] }, { ownerName: "Rachel Neill", recruiting: true });
    const mails = [], ups = [], puts = []; let mailbox = [];
    const rs = require("./resumes").register(null, { db, noTimer: true, mailbox: "rachel@anuraconnect.com", account: () => "acc", client: { call: async (p, i, o) => { assert.equal(o.binary, true); return Buffer.from("PDFDATA"); } },
      graph: async (u, p, o) => { if (/sendMail/.test(p)) { mails.push(JSON.parse(o.body).message); return {}; } if (/attachments\?/.test(p)) return { value: [{ id: "a", name: "Artis Resume.pdf", size: 9 }, { id: "b", name: "MSA.pdf", size: 9 }] }; if (/attachments\//.test(p)) return { contentBytes: Buffer.from("MAILPDF").toString("base64") }; return { value: mailbox }; },
      textOf: async (b) => "long enough resume text ".repeat(20) + b.toString(), ask: async (t) => /MAILPDF/.test(t) ? { isResume: true, firstName: "Chris", lastName: "Artis", email: "c@x.co", certifications: ["Willow"] } : { isResume: true, firstName: "Ray", lastName: "Sume", email: "ray@x.co", phone: "608-555-0110", title: "PM", history: [{ title: "PM", company: "A", from: "2020", to: "now" }] },
      person: async (p) => p.candidate_id ? { id: p.candidate_id, type: "Candidate" } : { id: 777, type: "Candidate" },
      read: async (p) => /^entityFiles/.test(p) ? { EntityFiles: [] } : /workHistories/.test(p) ? { data: [] } : { data: { id: 610, email: "kept@x.co" } }, write: async (p, b, m) => { puts.push([p, b]); return {}; }, upload: async (id, b, n) => { ups.push([id, b.toString(), n]); } });
    const sentFile = [{ id: "m1", fromUs: false, files: [{ id: "f1", name: "cv.pdf" }] }];
    await rs.fromChat("CLASSIC_ray", "Ray Sume, PMP", sentFile); await rs.fromChat("CLASSIC_ray", "Ray Sume, PMP", sentFile); await rs.fromChat("CLASSIC_odd", "Tina Other", [{ id: "m2", files: [{ id: "f2", name: "cv.pdf" }] }]);
    assert.equal(await rs.tick(), null, "off until it's switched on");
    mailbox = [{ id: "M1", subject: "Epic consultant", from: { emailAddress: { name: "Chris Artis", address: "c@x.co" } } }, { id: "M2", subject: "resume", from: { emailAddress: { name: "Jen", address: "jennifer@anuraconnect.com" } } }];
    await rs.tick({ force: true });
    const st = (await q("SELECT from_name, state, person_id, sent_to, why, data IS NOT NULL AS kept FROM resume_files ORDER BY id")).rows;
    assert.deepEqual(st.map(x => [x.from_name, x.state, x.person_id, x.sent_to, x.kept]), [["Ray Sume, PMP", "saved", 610, "jennifer@anuraconnect.com", true], ["Tina Other", "held", null, null, true], ["Chris Artis", "saved", 777, null, true]]);
    assert.match(st[1].why, /resume says Ray Sume, but Tina Other sent it/);
    assert.deepEqual(ups, [[610, "PDFDATA", "cv.pdf"], [777, "MAILPDF", "Artis Resume.pdf"]]); assert.equal(mails.length, 1, "only for a job, only to Anura"); assert.equal(mails[0].attachments[0].contentBytes, Buffer.from("PDFDATA").toString("base64"));
    const ray = puts.find(p => p[0] === "entity/Candidate/610")[1]; assert.equal(ray.email, undefined); assert.equal(ray.mobile, "608-555-0110"); assert.ok(puts.some(p => p[0] === "entity/CandidateWorkHistory"));
    await rs.tick({ force: true }); assert.deepEqual([ups.length, mails.length], [2, 1], "nothing twice");
    await q("DELETE FROM sourcing_candidates");

    // K82 K83 the team check finds its own work, writes what it learned, keeps the stronger label and doesn't repeat itself.
    let at = "carex", uses = 0; const calls = [];
    const li = { call: async (path, init) => {
      uses++; calls.push(path); if (/contracts$/.test(path)) return { contracts: ["carex", "anura"].map(n => ({ id: n, name: n, product: "recruiter", selected: n === at })) };
      if (/select$/.test(path)) { at = path.match(/contracts\/(\w+)/)[1]; return {}; }
      if (/\/users\//.test(path)) return { linkedin_recruiting_activity: [{ event: "MESSAGE", status: "ACCEPTED", last_updated_at: "2026-12-02T18:00:00Z", last_updated_by: { display_name: "Suzie Hall" } }] };
      const b = JSON.parse(init.body); const cy = { id: "x1", public_identifier: "cy-dee", display_name: "Cy Dee" }, di = { id: "x2", public_identifier: "di-eff", display_name: "Di Eff" };
      return { data: !b.last_name ? [{}] : b.recruiting_activity ? [cy] : [cy, di] };
    } };
    await db.bulkAddSourcing(461, [["Cy", "Dee"], ["Di", "Eff"], ["No", "Body"]].map(n => ({ firstName: n[0], lastName: n[1], source: "linkedin", overlapStatus: "clear", publicLinkedinUrl: "https://www.linkedin.com/in/" + n.join("-").toLowerCase() })), null, "Bella");
    const check = require("./team-check").register(null, { db, client: li, account: () => "acc", sleep: async () => {}, noTimer: true });
    assert.equal(await check.recover(), true); assert.equal(await check.tick(), null, "off until it's switched on"); assert.equal(uses, 0);
    await q("INSERT INTO engine_settings (k,v) VALUES ('team_check','on') ON CONFLICT (k) DO UPDATE SET v='on'");
    await q("DELETE FROM sourcing_candidates WHERE job_id <> 461");
    const ran = await check.tick(); assert.deepEqual([ran.people, ran.checked, ran.messaged, ran.unfound, ran.problem], [3, 2, 1, 1, ""]);
    const got = {}; (await db.getSourcingForJob(461)).forEach(c => { got[c.firstName] = c; });
    assert.equal(got.Cy.overlapStatus, "team_touched"); assert.match(got.Cy.overlapDetail, /Suzie Hall messaged them 12\/2\/2026, replied/);
    assert.equal(got.Di.overlapStatus, "clear"); assert.match(got.Di.overlapDetail, /not messaged/); assert.equal(got.No.overlapDetail, "");
    assert.equal(at, "carex"); const n = uses; assert.equal(await check.tick(), null, "not found is tried again tomorrow, not every minute"); assert.equal(uses, n);
    // K113 the firm watch: people who work at the best firms now are kept, new ones are counted, and each shows what we already know.
    await q("DELETE FROM sourcing_candidates"); await q("DELETE FROM candidates WHERE id IN (9301, 9302)");
    await q("INSERT INTO candidates (id,first_name,last_name,status) VALUES (9301,'Mia','Stone','Active'),(9302,'Dan','Ruiz','DNU')");
    await db.bulkAddSourcing(328, [{ firstName: "Mia", lastName: "Stone, PMP", source: "linkedin", overlapStatus: "clear" }], null, "Bella");
    await q("UPDATE sourcing_candidates SET msg_status='sent', msg_sent_at=NOW() WHERE first_name='Mia'");
    const fwFirms = require("./firms"), fwMedix = fwFirms.FIRMS.find(f => f.key === "medix"), fwCalls = [];
    let fwNow = Date.parse("2026-12-18T12:00:00Z");
    const fwPage = [
      { id: "m1", name: "Mia Stone", headline: "Epic MyChart Consultant", location: "Madison, WI", network_distance: "SECOND_DEGREE", public_identifier: "mia-stone", current_positions: [{ role: "MyChart Consultant", company: "Medix Technology" }] },
      { id: "m2", name: "Dan Ruiz", headline: "Epic HB Analyst at Medix", current_positions: [{ role: "HB Analyst", company: "Medix" }] },
      { id: "m3", name: "Old Hand", headline: "Formerly Medix", current_positions: [{ role: "Analyst", company: "Mayo Clinic" }] },
      { id: "m4", name: "LinkedIn Member", headline: "Epic Consultant at Medix" }];
    let fwOpenPage2 = []; const fwOpenCalls = [];
    let fwOpen = [fwPage[0]], fwOpenTotal = 12; // who Recruiter's open-to-work filter returns, and how many it says there are
    const fw = require("./firm-watch").create({ db, now: () => fwNow, search: async (body, cursor, road) => {
      if (body.spotlights) { fwOpenCalls.push(cursor); return { via: "recruiter", data: cursor ? { items: fwOpenPage2 } : { items: fwOpen, total_count: fwOpenTotal, next_cursor: fwOpenPage2.length ? "o2" : undefined } }; }
      fwCalls.push([body.keywords, cursor, road]); return { via: "recruiter", data: cursor ? { items: [] } : { items: fwPage, next_cursor: "c2", total_count: 300 } }; } });
    const fwFirst = await fw.sweep(fwMedix);
    assert.deepEqual([fwFirst.found, fwFirst.kept, fwFirst.added, fwFirst.via], [4, 3, 3, "recruiter"]); // the person who left is not kept
    assert.deepEqual(fwCalls, [['"Medix" AND Epic', null, null], ['"Medix" AND Epic', "c2", "recruiter"]]);
    const fwSecond = await fw.sweep(fwMedix);
    assert.equal(fwSecond.added, 0); // seen again, not new again
    assert.equal(fwSecond.query, '"Medix"'); // each look asks a different way, so a big firm is reached past one search's limit
    assert.equal((await fw.sweep(fwMedix)).query, '"Medix" AND (analyst OR consultant)');
    fwCalls.length = 0;
    const fwPeople = await fw.people("medix"), fwBy = n => fwPeople.find(x => x.name === n);
    assert.equal(fwPeople.length, 3);
    assert.deepEqual([fwBy("Mia Stone").candidate_id, fwBy("Mia Stone").messaged, fwBy("Mia Stone").title, fwBy("Mia Stone").degree, fwBy("Mia Stone").url, fwBy("Mia Stone").dnu], [9301, "#328", "MyChart Consultant", 2, "https://www.linkedin.com/in/mia-stone", false]);
    assert.equal(fwBy("Dan Ruiz").dnu, true);
    // K117 open to work at the firm: marked from Recruiter's filter, listed first, counted, and cleared when they close it.
    assert.deepEqual([fwBy("Mia Stone").open_to_work, fwBy("Dan Ruiz").open_to_work, fwPeople[0].name], [true, false, "Mia Stone"]);
    assert.equal((await fw.summary()).firms.find(f => f.key === "medix").open, 1);
    fwOpen = []; await fw.sweep(fwMedix);
    assert.equal((await fw.people("medix")).find(x => x.name === "Mia Stone").open_to_work, false);
    // A filter that didn't filter (same total as the plain search, or no total) marks nobody: the first live look marked a firm's president.
    fwOpen = fwPage.slice(0, 2); fwOpenTotal = 300; const fwIgnored = await fw.sweep(fwMedix);
    assert.deepEqual([fwIgnored.filter.worked, fwIgnored.open], [false, 0]);
    assert.equal((await fw.people("medix")).filter(x => x.open_to_work).length, 0);
    fwOpenTotal = undefined; assert.equal((await fw.sweep(fwMedix)).filter.worked, false);
    // A person's own flag counts whatever the filter does.
    fwPage[1].is_open_to_work = true; const fwFlag = await fw.sweep(fwMedix); delete fwPage[1].is_open_to_work;
    assert.deepEqual([fwFlag.flagged, fwFlag.open], [1, 1]);
    // K118 every page of the open-to-work results is read, so someone on page two is marked too.
    fwOpen = [fwPage[0]]; fwOpenTotal = 12; fwOpenPage2 = [fwPage[1]]; fwOpenCalls.length = 0;
    const fwDeep = await fw.sweep(fwMedix);
    assert.deepEqual([fwDeep.open, fwDeep.filter.complete, fwOpenCalls], [2, true, [null, "o2"]]);
    assert.deepEqual((await fw.people("medix")).filter(x => x.open_to_work).map(x => x.name).sort(), ["Dan Ruiz", "Mia Stone"]);
    fwOpenPage2 = [];
    fwOpen = [fwPage[0]]; fwOpenTotal = 12; await fw.sweep(fwMedix);
    assert.equal(fwBy("").candidate_id, null); // a hidden name is kept but matched to nobody
    // K119 the start of their current role is kept, the firm counts who is near six months in, and those people are listed ahead of the rest.
    fwPage[1].current_positions[0].started_on = new Date(fwNow - 150 * day).toISOString().slice(0, 7); // five months in
    fwPage[0].current_positions[0].started_on = "2019-03";
    await fw.sweep(fwMedix);
    const fwRoll = await fw.people("medix");
    assert.deepEqual([fwRoll.find(x => x.name === "Dan Ruiz").roll.soon, fwRoll.find(x => x.name === "Mia Stone").roll, fwRoll.find(x => x.name === "Mia Stone").current_start], [true, null, "2019-03-01"]);
    assert.ok(fwRoll.findIndex(x => x.name === "Dan Ruiz") < fwRoll.findIndex(x => x.name === ""), "near six months comes before the rest");
    const fwSum = await fw.summary(), fwRow = fwSum.firms.find(f => f.key === "medix");
    assert.equal(fwRow.soon, 1);
    assert.deepEqual([fwRow.total, fwRow.fresh, fwSum.on], [3, 3, true]);
    assert.equal(fwSum.firms.length, fwFirms.FIRMS.length);
    // One firm at a time, each at most once a day; a failed look comes round again in an hour.
    assert.notEqual((await fw.due()).key, "medix");
    for (const f of fwFirms.FIRMS) if (f.key !== "medix") await fw.sweep(f);
    assert.equal(await fw.due(), null);
    fwNow += 25 * 3600000; assert.equal((await fw.due()).key, "medix");
    const fwBad = require("./firm-watch").create({ db, now: () => fwNow, search: async () => { throw new Error("LinkedIn is down"); } });
    const fwBadLook = await fwBad.sweep(fwMedix);
    assert.match(fwBadLook.problem, /LinkedIn is down/);
    assert.equal((await fw.sweep(fwMedix)).query, fwBadLook.query); // a failed look doesn't use up its angle
    await fwBad.sweep(fwMedix);
    assert.equal((await fwBad.summary()).firms.find(f => f.key === "medix").total, 3); // nobody is lost when a look fails
    for (const f of fwFirms.FIRMS) if (f.key !== "medix") await fw.sweep(f); // the others are fresh, so only the failed one can come due
    fwNow += 30 * 60000; assert.equal(await fwBad.due(), null); fwNow += 40 * 60000; assert.equal((await fwBad.due()).key, "medix");
    // K114 the job brief reads the job and the notes filed on it from the real tables.
    await q("INSERT INTO notes (id,job_order_id,action,comments_text,commenting_person_name,date_added,is_deleted) VALUES (9401,328,'Client Call','Wants Pacific hours','Peter',$1,false),(9402,328,'Email','Deleted note','Peter',$1,true),(9403,460,'Email','Other job','Peter',$1,false)", [Date.parse("2026-12-18T10:00:00Z")]);
    const jbLib = require("./job-brief"), jbJob = await jbLib.load(db, 328);
    assert.equal(jbJob.title, "PM Rev Cycle"); assert.deepEqual(jbJob.notes.map(n => n.comments_text), ["Wants Pacific hours"]);
    assert.equal(await jbLib.load(db, 999999), null);
    await jbLib.save(db, 328, { mustHave: ["PMP"], keyPoints: [], at: "2026-12-18T09:00:00Z" });
    assert.equal(jbLib.stale(await jbLib.saved(db, 328), jbJob), true); // the note is newer than her read
    const jbMsg = await jbLib.forMessage(db, 328);
    assert.match(jbMsg.text, /for a client/); assert.match(jbMsg.text, /Wants Pacific hours/); assert.match(jbMsg.text, /Must-haves: PMP/); assert.doesNotMatch(jbMsg.text, /Maine Health/);
  } finally { // dropping with FORCE also closes db.js's own connections

    await admin.query("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)").catch(() => {});
    await admin.end();
  }
});
