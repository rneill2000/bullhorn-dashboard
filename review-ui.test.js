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

const P = (o) => RV.pile(Object.assign({ overlap: { status: "clear" }, reviewStatus: "pending", msgStatus: "none" }, o));
test("K66 everyone is in one pile, and only people who need Rachel are in front of her", () => {
  assert.equal(P({}), "deck");
  assert.equal(P({ overlap: { status: "team_touched" } }), "deck");
  assert.equal(P({ overlap: { status: "unchecked" } }), "checking");
  assert.equal(P({ overlap: { status: "client" } }), "skipped");
  assert.equal(P({ overlap: { status: "on_job" }, reviewStatus: "approved" }), "skipped");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "approved" }), "ready");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "drafted", msgDraft: "x" }), "deck");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "sent" }), "sent");
  assert.equal(P({ reviewStatus: "approved", msgStatus: "queued" }), "going"); assert.equal(P({ reviewStatus: "approved", msgStatus: "sending" }), "going"); assert.equal(P({ reviewStatus: "approved", msgStatus: "failed" }), "failed");
});

test("K66 a possible client can't get a yes, and names and notes can't run code", () => {
  const c = { id: 1, name: "<img onerror=x>", firstName: "A", overlap: { status: "clear", clientFlag: "maybe", reasons: ["<script>"] }, msgDraft: "hi" };
  const out = RV.card(c) + RV.actions(c);
  assert.doesNotMatch(out, /RV\.yes|<img|<script>/); assert.match(out, /Not a client/);
  c.overlap = { status: "clear" }; assert.match(RV.actions(c), /RV\.yes\(1\)[\s\S]*Message A</);
  assert.match(RV.actions({ id: 2, name: "B", overlap: { status: "clear" } }), /disabled>Loading the message/);
});

test("K75 the card carries a real bio: what they do, and where they've worked", () => {
  const out = RV.card({ id: 1, name: "Karla", overlap: { status: "clear" }, aiRead: { summary: "Not fully read yet, so check their LinkedIn first. Senior Consultant", history: [{ title: "Program Manager", company: "Henry Ford", from: "2026", to: "now", contract: true }, { title: "Lead", company: "Lee Health", from: "2021", to: "2021" }] } });
  assert.match(out, /2026–now<\/span><div>Program Manager<i>Henry Ford · contract/); assert.match(out, />2021<\/span>/);
  assert.doesNotMatch(out, /Not fully read/);
});

test("K76 one clear Send button when messages are ready; while they go it says so and can be stopped", () => {
  const p = (o) => Object.assign({ deck: [], ready: [], going: [], failed: [], sent: [], checking: [], skipped: [] }, o);
  assert.equal(RV.sendBar(p({})), "");
  assert.match(RV.sendBar(p({ ready: [{ firstName: "Ann" }, { firstName: "Bo" }] })), /2 messages ready[\s\S]*Ann, Bo[\s\S]*RV\.sheet\('send'\)[\s\S]*Read and send/);
  const on = RV.sendBar(p({ ready: [{ firstName: "Ann" }], going: [{}], failed: [{}] }));
  assert.match(on, /Sending 1 message…[\s\S]*Stop/); assert.doesNotMatch(on, /RV\.send\(\)/); assert.match(on, /1 message didn't send/);
});

test("K79 every card answers whether anyone has reached out before", () => {
  const card = (o, m) => RV.card(Object.assign({ id: 1, name: "A", overlap: o }, m));
  assert.match(card({ status: "team_touched", reasons: ["Bullhorn: LinkedIn InMail, Suzie Hall (2026-12-02)"] }), /Reached out before: yes<\/b><div>Bullhorn: LinkedIn InMail, Suzie Hall/);
  assert.match(card({ status: "clear", reasons: [] }), /not fully checked[\s\S]*Anura Recruiter hasn't been checked/);
  assert.match(card({ status: "clear" }, { maybeBullhorn: true }), /not sure[\s\S]*same person/);
  const both = card({ status: "team_touched", clientFlag: "maybe", reasons: ["Works at X. Could be part of current client Y; confirm before approving.", "Bullhorn: Reached Out (2026-11-01)"] });
  assert.match(both, /Could be a current client[\s\S]*Reached out before: yes/);
});

test("K79 every card says whether they're in Bullhorn", () => {
  assert.match(RV.card({ id: 1, name: "A", liDegree: 1, overlap: { status: "clear" } }), /Not in Bullhorn/);
  const inBh = RV.card({ id: 1, name: "A", liDegree: 1, candidateId: 7, bhStatus: "Active", overlap: { status: "clear" } });
  assert.match(inBh, /In Bullhorn<\/b> · Active/); assert.doesNotMatch(inBh, /Not in Bullhorn/);
});

test("K80 every list answers the same three things: connection, Bullhorn, reached out before", () => {
  const t = (c) => Array.from(RV.facts(c), (f) => f.text);
  assert.deepEqual(t({ liDegree: 1, overlap: { status: "clear" } }), ["Your 1st connection", "Not in Bullhorn", "Anura Recruiter not checked yet"]);
  assert.deepEqual(t({ liDegree: 2, candidateId: 7, bhStatus: "Active", overlap: { status: "team_touched", reasons: ["Works at X, a current client", "Bullhorn: InMail, Suzie Hall (2026-12-02)"] } }), ["2nd connection", "In Bullhorn · Active", "Reached out before · Bullhorn: InMail, Suzie Hall (2026-12-02)"]);
  const looked = { liDegree: 1, overlap: { status: "clear", reasons: ["Anura Recruiter checked 12/16: in 1 project, not contacted."] } };
  assert.equal(t(looked)[2], looked.overlap.reasons[0]); assert.match(RV.card(Object.assign({ id: 1, name: "A" }, looked)), /Reached out before: no<\/b><div>Anura Recruiter checked 12\/16/);
  assert.deepEqual(t({}), ["Connection not checked", "Not in Bullhorn", "Outreach not checked yet"]);
  assert.deepEqual(t({ maybeBullhorn: true, overlap: { status: "clear" } }).slice(1), ["Maybe in Bullhorn (same name)", "Reached out before: not sure"]);
  assert.match(t({ msgStatus: "sent", msgSentAt: "2026-12-16T18:00:00Z", overlap: { status: "clear" } })[2], /^Messaged for this job 12\/16/);
  assert.doesNotMatch(RV.factLine({ bhStatus: "<img>", candidateId: 1 }), /<img/);
  assert.match(RV.card({ id: 1, name: "A", overlap: { status: "clear" } }), /Connection not checked/);
  const page = fs.readFileSync(require("node:path").join(__dirname, "public/index.html"), "utf8");
  assert.equal((page.match(/srcFacts\(c\)/g) || []).length, 4, "board, table and pop-up use it, plus its definition");
});

test("K81 an out-of-date page refreshes itself, or offers to when something is half typed", async () => {
  const run = async (typed) => {
    let v = "a", tick, reloads = 0; const added = [];
    const doc = { hidden: false, querySelectorAll: () => (typed ? [{ offsetParent: {}, value: "hi", defaultValue: "" }] : []), addEventListener() {}, getElementById: () => added[0] || null, createElement: () => ({ style: {} }), body: { appendChild: (b) => added.push(b) } };
    vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname, "public/fresh.js"), "utf8"), { window: {}, document: doc, location: { reload: () => reloads++ }, setInterval: (f) => { tick = f; }, fetch: async () => ({ ok: true, json: async () => ({ v }) }) });
    const wait = () => new Promise((r) => setImmediate(r));
    await wait(); v = "b"; tick(); await wait(); tick(); await wait();
    return { reloads, added };
  };
  assert.ok((await run(false)).reloads >= 1);
  const t = await run(true); assert.equal(t.reloads, 0); assert.equal(t.added.length, 1); assert.match(t.added[0].textContent, /refresh/);
});

test("K90 nothing goes out unread: each message is shown in full with who gets it and how, and can be edited or dropped", () => {
  const out = RV.outbox([{ id: 1, name: "Ann Lee", firstName: "Ann", title: "PM", company: "Acme", liDegree: 1, msgDraft: "Hi Ann <b>", overlap: { status: "clear" } }, { id: 2, name: "Bo Ray", firstName: "Bo", liDegree: 2, msgDraft: "Hi Bo", msgSubject: "Epic PM", overlap: { status: "clear" } }]);
  assert.match(out, /Ann Lee[\s\S]*PM, Acme[\s\S]*LinkedIn message from you[\s\S]*Hi Ann &lt;b&gt;[\s\S]*Don't send/); assert.match(out, /Recruiter InMail · Subject: Epic PM[\s\S]*Hi Bo/); assert.match(out, /RV\.send\(\)">Send all 2</);
  const rd = (f) => fs.readFileSync(require("node:path").join(__dirname, f), "utf8");
  assert.doesNotMatch(rd("public/today.js"), /sourcing\/"[^;]*\/send"/); assert.match(rd("public/today.js"), /Read and send/); assert.match(rd("message-sender.js"), /if \(!ids\) return res\.status\(400\)/);
});

test("K103 Email instead shows only for someone in Bullhorn whose message failed for want of a LinkedIn link", () => {
  const f = (o) => RV.canEmail(Object.assign({ msgStatus: "failed", candidateId: 9, msgNote: "No LinkedIn link on file. Open their record to call or email." }, o));
  assert.deepEqual([f({}), f({ candidateId: null }), f({ msgNote: "LinkedIn wouldn't send this one." }), f({ msgNote: "Email to a@b.co is waiting for your OK on Today." }), f({ msgStatus: "sent" })], [true, false, false, false, false]);
});

test("K105 the job sheet shows what Bella took from the job, and says where it came from", () => {
  const out = RV.bellaRead({ mustHave: ["MyChart certified", "MyChart build is their main work <b>"], keyPoints: ["System-guided scheduling project"], notesRead: 3 });
  assert.match(out, /Must-haves Bella is holding people to[\s\S]*MyChart certified[\s\S]*What matters on this job[\s\S]*System-guided scheduling/);
  assert.match(out, /description and 3 team notes/); assert.match(out, /Tell Bella/);
  assert.doesNotMatch(out, /<b>/);
  assert.match(RV.bellaRead({ mustHave: ["x"], notesRead: 0 }), /No team notes are filed/);
  assert.match(RV.bellaRead({ mustHave: ["x"], notesRead: null }), /couldn't read the team's notes/);
  assert.match(RV.bellaRead(null), /hasn't read this job yet/);
});

test("K114 the job sheet says when Bella read the job and when it has changed since", () => {
  const read = { mustHave: ["x"], notesRead: 2, at: "2026-12-18T15:00:00Z" };
  assert.match(RV.bellaRead(read), /Read Dec 18\. From the description and 2 team notes/);
  assert.doesNotMatch(RV.bellaRead(read), /changed after she read it/);
  assert.match(RV.bellaRead(read, true), /The job or its notes changed after she read it\. She reads it again at the start of her next search\./);
});

test("K117 a card says when someone is open to work on LinkedIn, after the three facts that are always there", () => {
  const base = { liDegree: 2, candidateId: 7, overlap: { status: "clear" } };
  const f = RV.facts(Object.assign({ aiRead: { openToWork: true } }, base));
  assert.equal(f.length, 4); assert.equal(f[0].text, "2nd connection"); assert.match(f[1].text, /In Bullhorn/); assert.equal(f[3].text, "Open to work on LinkedIn · a hint, not a promise");
  assert.equal(RV.facts(Object.assign({ aiRead: { openToWork: true, openStrong: true } }, base))[3].text, "Open to work · employed by a health system, so a real sign");
  assert.equal(RV.facts(Object.assign({ aiRead: {} }, base)).length, 3);
  assert.match(RV.factLine(Object.assign({ aiRead: { openToWork: true } }, base)), /class="known">Open to work on LinkedIn · a hint/);
});
