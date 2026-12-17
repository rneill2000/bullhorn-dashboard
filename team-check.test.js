"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const unipile = require("./unipile");
const tc = require("./team-check");

const P = (id, first, last, o) => Object.assign({ id, firstName: first, lastName: last, company: "Acme Health", source: "linkedin", reviewStatus: "pending", overlapStatus: "clear", overlapDetail: "", publicLinkedinUrl: "https://www.linkedin.com/in/" + first.toLowerCase() }, o);
const R = (slug, name, o) => Object.assign({ id: "AE" + slug, public_identifier: slug, display_name: name, work_experience: [{ company: { name: "Acme Health" } }] }, o);

/** A pretend LinkedIn with two accounts. */
function world(o) {
  o = Object.assign({ selected: "carex", messaged: [], all: [], away: null }, o);
  const log = [];
  const client = { call: async (path, init, opts) => {
    log.push(o.selected + " " + path.replace("/acc", "").split("?")[0]);
    if (o.fail && o.fail(path, o)) throw o.fail(path, o);
    // Like the real one: a list that isn't asked for fresh is a saved copy from before any switch.
    if (/contracts$/.test(path)) assert.equal(opts.maxAge, 0, "must be asked fresh");
    if (/contracts$/.test(path)) return { contracts: [{ id: "carex", name: "Carex Consulting Group Inc - RPS", product: "recruiter" }, { id: "anura", name: "Anura Connect", product: "recruiter" }].slice(0, o.accounts || 2).map(c => Object.assign(c, { selected: c.id === o.selected })) };
    if (/select$/.test(path)) { const to = path.match(/contracts\/(\w+)/)[1]; if (!(o.stuck && to === "carex")) o.selected = to; return {}; }
    if (/search\/people/.test(path)) { const b = JSON.parse(init.body); o.bodies = (o.bodies || []).concat([b]); if (!b.last_name) return { data: o.noHistory ? [] : [{}] }; return { data: b.recruiting_activity ? o.messaged : o.all }; }
    if (/\/users\//.test(path)) return { specifics: { linkedin_recruiting_activity: { items: [{ event: "PROFILE_VIEW", last_updated_at: "2026-12-16T10:00:00Z", last_updated_by: { display_name: "Suzie Hall" } }, { event: "MESSAGE", status: "AWAITING_REPLY", last_updated_at: "2026-12-02T18:00:00Z", last_updated_by: { display_name: "Suzie Hall" } }] } } };
    throw new Error("unexpected " + path);
  } };
  const t = tc.create({ client, account: () => "acc", sleep: async () => {}, now: () => new Date("2026-12-17T18:00:00Z").getTime(), getAway: async () => o.away, saveAway: async v => { o.away = v; } });
  return { t, o, log };
}

test("K82 who, when and no reply for someone the team messaged; 'not messaged' only for someone found there; not found stays unchecked", async () => {
  const w = world({ messaged: [R("greg", "Greg Puciata", { hiring_project: { name: "299 Sales", pipeline_stage: "CONTACTED" } })], all: [R("greg", "Greg Puciata"), R("kate", "Kate Grimm")] });
  const r = await w.t.check([P(1, "Greg", "Puciata"), P(2, "Kate", "Grimm"), P(3, "Tom", "Vajda, MBA, PMP")], 328);
  assert.equal(r.problem, ""); assert.deepEqual([r.checked, r.messaged, r.unfound], [2, 1, 1]);
  assert.deepEqual(r.results.get(1), { status: "team_touched", detail: "Anura Recruiter checked 12/17: Suzie Hall messaged them 12/2/2026, no reply yet. Project: 299 Sales.", whoUnread: false });
  assert.equal(r.results.get(2).detail, "Anura Recruiter checked 12/17: not messaged."); assert.equal(r.results.get(3).detail, "");
  assert.ok(w.o.bodies[1].last_name.includes("vajda"), "credentials are left off the name");
  assert.equal(w.o.selected, "carex"); assert.equal(w.o.away, null);
});

test("K82 the same name alone is never called the same person, and a different profile is never a match", () => {
  const c = P(1, "Ann", "Lee", { company: "Acme Health" });
  assert.equal(tc.same(c, R("ann", "Ann Lee")), "yes"); assert.equal(tc.same(c, R("ann-9", "Ann Lee")), "");
  const bare = Object.assign({}, c, { publicLinkedinUrl: "", linkedinUrl: "" });
  assert.equal(tc.same(bare, R("x", "Ann Lee, PMP")), "yes"); assert.equal(tc.same(bare, R("x", "Ann Lee", { work_experience: [] })), "name"); assert.equal(tc.same(bare, R("x", "Ann Park")), "");
  assert.match(tc.verdict({ messaged: "name" }, 328, "12/17").detail, /Check if it's the same person/);
});

test("K82 messaged for this job is a hard stop; a project with no message isn't 'contacted'; numbers must match whole", () => {
  assert.equal(tc.verdict({ messaged: "yes", project: { name: "328 Maine Health PM", stage: "CONTACTED" } }, 328, "12/17").status, "on_job");
  assert.match(tc.verdict({ messaged: "yes", project: { name: "299 Sales", stage: "REPLIED" } }, 328, "12/17").detail, /they replied\. Who and when isn't read yet/);
  assert.deepEqual(tc.verdict({ messaged: "", found: true, project: { name: "299 Sales" } }, 328, "12/17"), { status: "", detail: "Anura Recruiter checked 12/17: not messaged. Project: 299 Sales." });
  assert.equal(tc.forJob("1328 PM", 328), false); assert.equal(tc.forJob("Maine #328", 328), true);
  assert.equal(tc.merge("In the Recruiter project X Anura Recruiter checked 12/1: not messaged.", "Anura Recruiter checked 12/17: new."), "In the Recruiter project X Anura Recruiter checked 12/17: new.");
});

test("K82 nothing is called clear when the team's account or its history can't be seen", async () => {
  for (const o of [{ accounts: 1 }, { noHistory: true }]) { const w = world(Object.assign({ all: [R("kate", "Kate Grimm")] }, o)), r = await w.t.check([P(2, "Kate", "Grimm")], 328); assert.ok(r.problem); assert.equal(r.results.size, 0); assert.equal(w.o.selected, "carex"); assert.equal(w.o.away, null); }
});

test("K83 an error partway still brings her home; if it can't, Recruiter stays shut until a restart fixes it", async () => {
  const boom = world({ fail: p => /search/.test(p) && Object.assign(new Error("limit"), { status: 429, rateLimited: true }) });
  assert.match((await boom.t.check([P(2, "Kate", "Grimm")], 1)).problem, /limit/); assert.equal(boom.o.selected, "carex"); assert.equal(boom.o.away, null);
  const w = world({ stuck: true, all: [R("kate", "Kate Grimm")] });
  assert.match((await w.t.check([P(2, "Kate", "Grimm")], 1)).problem, /sending is paused/); assert.equal(w.o.away, "carex");
  let sent = 0; const c = unipile.create({ base: () => "x", account: () => "acc", key: () => "k", fetch: async () => { sent++; return { ok: true, status: 200, text: async () => "{}" }; } });
  for (const p of ["/acc/inboxes/RECRUITER_PRIMARY/chats/send", "/acc/chats/c1/messages/send", "/acc/linkedin/recruiter/search/people"]) await assert.rejects(c.call(p, {}, { takeSeat: true }), e => e.wrongAccount && e.sessionConflict);
  assert.equal(sent, 0); await c.call("/acc/inboxes/CLASSIC_PRIMARY/chats/send"); assert.equal(sent, 1);
  w.o.stuck = false; assert.equal(await w.t.recover(), true); assert.equal(w.o.selected, "carex"); assert.equal(w.o.away, null);
  await c.call("/acc/inboxes/RECRUITER_PRIMARY/chats/send"); assert.equal(sent, 2);
});

test("K83 everyone else waits while she's away, calls in progress finish first, and another copy of the app can hold sends", async () => {
  const order = []; let free; const slow = new Promise(r => { free = r; });
  const c = unipile.create({ base: () => "", account: () => "acc", key: () => "k", fetch: async u => { if (u === "/first") await slow; order.push(u); return { ok: true, status: 200, text: async () => "{}" }; } });
  const a = c.call("/first"), v = unipile.alone(async pass => { order.push("in"); await c.call("/mine", {}, { pass }); await new Promise(r => setTimeout(r, 5)); order.push("out"); }), b = c.call("/later");
  setTimeout(free, 5); await Promise.all([a, v, b]);
  assert.deepEqual(order, ["/first", "in", "/mine", "out", "/later"]);
  unipile.guardSends(async () => true); await assert.rejects(c.call("/acc/inboxes/RECRUITER_PRIMARY/chats/send"), e => e.wrongAccount);
  await c.call("/acc/inboxes/RECRUITER_PRIMARY/chats"); unipile.guardSends(null);
});
