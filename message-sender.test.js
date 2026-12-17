"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const s = require("./message-sender");

function setup(rows, call) {
  const calls = [], saved = [], clock = { t: 1e12 };
  const find = (id) => rows.find(r => r.id === id);
  const db = { ready: true,
    getSourcingForJob: async () => rows, getSourcingOverlapContext: async () => ({}),
    getOne: async (q, v) => { if (/bella_people/.test(q)) return { li_id: "AEMAsaved" }; if (/FROM candidates/.test(q)) { if (rows.dbDown) throw new Error("db down"); if (/WHERE id = \$1/.test(q)) { const c = rows.find(r => r.candidateId === v[0]); return c ? { id: v[0], status: c.bhStatus || "Active", last_name: c.lastName } : null; } const tw = (rows.twins || []).find(t => t.first === v[0]); return tw ? { id: tw.id, status: tw.status, last_name: tw.last } : null; } const n = rows.find(r => r.msgStatus === "queued" && !(v && v[0] && r.liDegree === 1)); if (!n) return null; n.msgStatus = "sending"; return { id: n.id, job_id: 1 }; },
    query: async (q, v) => { if (/^ALTER/.test(q)) return {}; const r = find(v[0]); if (/msg_status='sent'/.test(q)) { r.msgStatus = "sent"; saved.push(v); } else if (r && r.msgStatus === v[1]) { r.msgStatus = v[2]; r.note = v[3]; } return { rowCount: 1 }; } };
  const m = s.register(null, { db, noTimer: true, now: () => clock.t, pause: () => 0, account: () => "acc", client: { call: async (p, i, o) => { calls.push([p, i && i.body && JSON.parse(i.body), o]); return call ? call(p) : /\/users\//.test(p) ? { id: "ACoAclassic" } : { chat_id: "c1" }; } } });
  return { m, calls, saved, clock };
}
const P = (o) => Object.assign({ id: 1, firstName: "Ann", reviewStatus: "approved", msgStatus: "queued", msgDraft: "Hi Ann", msgSubject: "PM", overlapStatus: "clear", publicLinkedinUrl: "https://www.linkedin.com/in/ann" }, o);

test("K76 a 1st-degree connection gets a personal message; everyone else an InMail with subject and signature", async () => {
  const rows = [P({ liDegree: 1 }), P({ id: 2, liDegree: 2 })], t = setup(rows);
  assert.equal(await t.m.tick(), "sent"); assert.equal(await t.m.tick(), "sent"); assert.equal(await t.m.tick(), null);
  assert.match(t.calls[0][0], /\/users\/ann\?variant=linkedin_classic/);
  assert.deepEqual(t.calls[1].slice(0, 2), ["/acc/inboxes/CLASSIC_PRIMARY/chats/send", { users_ids: "ACoAclassic", text: "Hi Ann" }]);
  assert.equal(t.calls[2][0], "/acc/inboxes/RECRUITER_PRIMARY/chats/send"); assert.equal(t.calls[2][1].users_ids, "AEMAsaved");
  assert.equal(t.calls[2][1].specifics.linkedin.recruiter.subject, "PM"); assert.match(t.calls[2][1].specifics.linkedin.recruiter.signature, /Rachel Neill/);
  assert.deepEqual(rows.map(r => r.msgStatus), ["sent", "sent"]);
});

test("K76 if we can't tell whether it went out, it is never sent again", async () => {
  for (const e of [Object.assign(new Error("timeout"), {}), Object.assign(new Error("x"), { status: 502 })]) {
    const rows = [P({ liDegree: 2 })], t = setup(rows, () => { throw e; });
    assert.equal(await t.m.tick(), "failed"); assert.equal(await t.m.tick(), null);
    assert.equal(t.calls.length, 1); assert.equal(rows[0].msgStatus, "failed"); assert.equal(rows[0].note, s.UNSURE);
  }
});

test("K76 a LinkedIn limit waits and keeps the message in line; a refusal says why", async () => {
  const rows = [P({ liDegree: 2 })], t = setup(rows, () => { throw Object.assign(new Error("429"), { status: 429, rateLimited: true, retryAfterSec: 600 }); });
  assert.equal(await t.m.tick(), "waiting"); assert.equal(rows[0].msgStatus, "queued"); assert.equal(await t.m.tick(), null); assert.equal(t.calls.length, 1);
  assert.equal(s.outcome(Object.assign(new Error("provider/usage_limit_reached"), { status: 403 })).fail, "No InMail credits left.");
});

test("K76 nothing goes to a client, someone already on the job, an unapproved person or with an unfinished message", async () => {
  for (const o of [{ overlapStatus: "client" }, { overlapStatus: "on_job" }, { reviewStatus: "skipped" }, { msgDraft: "Hi {firstName}" }, { msgDraft: " " }]) {
    const rows = [P(o)], t = setup(rows); assert.equal(await t.m.tick(), "stopped"); assert.equal(t.calls.length, 0); assert.equal(rows[0].msgStatus, "failed"); assert.ok(rows[0].note);
  }
  const rows = [P({ publicLinkedinUrl: "", liDegree: 1 })], t = setup(rows); assert.equal(await t.m.tick(), "failed"); assert.match(rows[0].note, /No LinkedIn link/);
});

test("K96 when profile lookups are used up, connections wait and InMails keep going; it looks again in 15 minutes", async () => {
  const limit = Object.assign(new Error("429"), { status: 429, rateLimited: true, retryAfterSec: 7 * 3600 });
  let open = false;
  const rows = [P({ liDegree: 1 }), P({ id: 2, liDegree: 2 }), P({ id: 3, liDegree: 1 })], t = setup(rows, (p) => { if (/\/users\//.test(p)) { if (!open) throw limit; return { id: "ACoAclassic" }; } return { chat_id: "c1" }; });
  assert.equal(await t.m.tick(), "waiting"); assert.equal(rows[0].msgStatus, "queued");
  assert.equal(await t.m.tick(), "sent"); assert.deepEqual(rows.map(r => r.msgStatus), ["queued", "sent", "queued"]);
  assert.equal(await t.m.tick(), null); assert.equal(t.calls.filter(c => /\/users\//.test(c[0])).length, 1, "the second connection isn't even looked up");
  open = true; t.clock.t += 16 * 60000; // Rachel raised the limit: no seven-hour wait
  assert.equal(await t.m.tick(), "sent"); assert.equal(await t.m.tick(), "sent"); assert.deepEqual(rows.map(r => r.msgStatus), ["sent", "sent", "sent"]);
  assert.equal(s.outcome(limit).wait, 15 * 60000);
});

test("K100 someone marked DNU in Bullhorn is never messaged, even if approved", async () => {
  for (const st of ["DNU", "Do Not Use", " dnu "]) {
    const rows = [P({ liDegree: 2, candidateId: 9, bhStatus: st })], t = setup(rows);
    assert.equal(await t.m.tick(), "stopped"); assert.equal(t.calls.length, 0); assert.equal(rows[0].msgStatus, "failed"); assert.match(rows[0].note, /in Bullhorn\. Not sent/);
  }
  const ok = [P({ liDegree: 2, candidateId: 9, bhStatus: "Active" })], t2 = setup(ok); assert.equal(await t2.m.tick(), "sent");
});

test("K100 a same-name DNU holds the message, and a check that can't run never sends", async () => {
  const rows = [P({ liDegree: 2, firstName: "Ann", lastName: "Lee, PMP" })]; rows.twins = [{ id: 44, first: "ann", last: "Lee", status: "DNU - per client" }];
  const t = setup(rows); assert.equal(await t.m.tick(), "stopped"); assert.equal(t.calls.length, 0); assert.match(rows[0].note, /Someone with this name is marked DNU - per client in Bullhorn \(#44\)[\s\S]*Not sent/);
  const down = [P({ liDegree: 2, candidateId: 9, lastName: "Lee" })]; down.dbDown = true;
  const t2 = setup(down); assert.equal(await t2.m.tick(), "waiting"); assert.equal(t2.calls.length, 0); assert.equal(down[0].msgStatus, "queued", "kept in line, not sent and not failed");
});
