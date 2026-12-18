"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("./sourcing-engine");

test("K60 Bella reads the title, Rachel's must-haves and the internal notes before the public posting", () => {
  const t = engine.jobText({ id: 328, title: "Project Manager: Revenue Cycle", client_name: "Maine Health", description: "<p>Epic RCM experience</p>", public_description: "<p>Epic Inpatient experience</p>" }, "PMP");
  const at = s => { const i = t.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at("Revenue Cycle") < at("PMP") && at("PMP") < at("Epic RCM") && at("Epic RCM") < at("Epic Inpatient"));
});

test("K60 a job with only a public posting still works, and an identical one isn't repeated", () => {
  assert.match(engine.jobText({ id: 1, title: "HB", public_description: "Resolute HB" }), /PUBLIC POSTING:\nResolute HB/);
  assert.equal(engine.jobText({ id: 1, title: "HB", description: "same", public_description: "same" }).match(/same/g).length, 1);
});

test("K59 a finished search says so when LinkedIn didn't work", () => {
  const r = { considered: 15, people: [{ band: "A" }], job: { app: "HB" }, stats: { linkedin: { read: 0, problem: "your Recruiter seat is open somewhere else" } } };
  assert.match(engine.doneNote(r), /^LinkedIn search didn't work, so these are Bullhorn people only: your Recruiter seat/);
  r.stats.linkedin.read = 12;
  assert.match(engine.doneNote(r), /^LinkedIn stopped after 12 profiles/);
  r.stats.linkedin.problem = "";
  assert.match(engine.doneNote(r), /^Kept 1 /);
  Object.assign(r.stats.linkedin, { found: 312, skipped: 240, read: 40, left: 32 });
  assert.match(engine.doneNote(r), /^LinkedIn: 312 found, 240 skipped from the blurb, 40 profiles read, 32 more worth reading\. Kept 1 /);
});

test("K67 job titles are searched first, her connections before everyone", () => {
  const plan = engine.searchPlan({ title: "Project Manager: Revenue Cycle", app: "Resolute HB", apps: ["Resolute PB", "Epic Cadence"], titles: ["Epic Project Manager", "Program Manager"], searches: ["a", "b", "c", "d", "e"] });
  assert.deepEqual(plan[0].body.network_distance, [1]);
  assert.deepEqual(plan[1].body.job_title[0], { name: "Epic Project Manager", priority: "CAN_HAVE", preferences: "CURRENT" });
  assert.equal(plan[1].body.keywords, 'Epic AND ("HB" OR "PB" OR "Cadence" OR "revenue cycle")');
  assert.equal(plan.length, 8); assert.deepEqual(plan[4].body, { keywords: "a" });
  // K117 open to work: Recruiter's own filter, right after the title search.
  assert.deepEqual([plan[2].q, plan[2].open, plan[2].body.spotlights, plan[2].body.job_title.length], ["Open to work, by title", true, ["OPEN_TO_WORK"], 2]);
  // The best firms get their own search: everyone there who works in the job's apps.
  assert.equal(plan[3].body.keywords, '("Medix" OR "Evergreen Healthcare Partners" OR "Incisive" OR "Health Data Movers" OR "Pivot Point Consulting") AND Epic AND ("HB" OR "PB" OR "Cadence")');
  assert.equal(engine.searchPlan({ title: "HB", searches: ["a"] }).length, 1);
});

test("K68 people read for another job come back when they fit; misfits, clients and people already listed don't", () => {
  const f = (o) => Object.assign({ mainApp: "Resolute HB", certifications: ["Resolute HB"], roleType: "pm", currentType: "independent_1099", company: "Self", lastHandsOnBuild: "current" }, o);
  const r = (id, first, facts) => ({ li_id: id, fetched_at: "2026-12-10T12:00:00Z", facts: { who: { firstName: first, lastName: "X" }, facts: facts } });
  const out = engine.pickRemembered([r("1", "Ann", f()), r("2", "Bob", f({ mainApp: "Willow", certifications: ["Willow"] })), r("3", "Cat", f({ company: "ChristianaCare", currentType: "health_system_fte" })), r("4", "Dee", f()), r("5", "Eve", f({ credentialed: true })), r("6", "Fay", f({ company: "ChristianaCare" }))],
    { app: "Resolute HB", role: "pm" }, ["ChristianaCare"], new Set(["dee x"]));
  assert.deepEqual(out.map(c => c.firstName).sort(), ["Ann", "Fay"], "the client's employee is out; a consultant on contract there is fine"); assert.match(out[0].why, /Profile read 12\/10/);
  const old = engine.pickRemembered([Object.assign(r("1", "Ann", f()), { fetched_at: "2024-01-05T12:00:00Z" })], { app: "Resolute HB", role: "pm" }, [], new Set());
  assert.match(old[0].why, /Profile read 1\/5\/2024, so check it's current/);
});

test("K72 with no profile reads left, strong search results still show, as a maybe that says it isn't fully read", () => {
  const p = { id: "x", display_name: "Ann Bee", headline: "Epic PM", network_distance: "FIRST_DEGREE", public_identifier: "ann-bee", work_experience: [{ job_title: "Old", company: { name: "Z" }, ended_on: "01/01/2020" }, { job_title: "Epic PM", company: { name: "Nordic" } }] };
  const c = engine.fromBlurb({ p: p, score: 95, why: "Epic PM, rev cycle" });
  assert.deepEqual([c.firstName, c.lastName, c.title, c.company, c.band, c.liDegree, c.publicLinkedinUrl], ["Ann", "Bee", "Epic PM", "Nordic", "B", 1, "https://www.linkedin.com/in/ann-bee"]);
  assert.ok(c.score < 70); assert.match(c.facts.summary, /^Not fully read yet/);
  assert.equal(engine.fromBlurb({ p: p, score: 60, why: "" }), null);
  assert.equal(engine.fromBlurb({ p: { id: "y", display_name: "LinkedIn Member" }, score: 95, why: "" }), null);
  assert.match(engine.doneNote({ people: [], job: {}, stats: { linkedin: { found: 400, read: 0, thin: 12, problem: "limit used up" } } }), /^No new profiles opened: limit used up\. Showing 12 straight from the search results/);
});

test("K75 a full Recruiter search result is enough: work history newest first, no profile read needed", () => {
  const p = { visibility: "full", work_experience: [{ job_title: "Lead", company: { name: "Lee" }, started_on: "01/01/2021", ended_on: "01/31/2026", employment_type: "CONTRACT" }, { job_title: "PM", company: { name: "Henry Ford" }, started_on: "02/01/2026" }, { job_title: "Old", company: "Z", start: "2010-01", end: "2012-01" }] };
  assert.ok(engine.isFull(p)); assert.ok(!engine.isFull({ visibility: "partial", work_experience: [{}] }));
  assert.deepEqual(engine.workHistory(p).map(j => [j.title, j.company, j.from, j.to, j.contract]), [["PM", "Henry Ford", "2026", "now", false], ["Lead", "Lee", "2021", "2026", true], ["Old", "Z", "2010", "2012", false]]);
});

test("K78 names come from LinkedIn, and nobody reaches the list without one", () => {
  assert.deepEqual(engine.personName({ display_name: "Karla Ingersoll, PMP" }, {}), { firstName: "Karla", lastName: "Ingersoll" });
  assert.deepEqual(engine.personName({ first_name: "Ann", last_name: "de la Cruz" }, { firstName: "X" }), { firstName: "Ann", lastName: "de la Cruz" });
  assert.deepEqual(engine.personName({ display_name: "LinkedIn Member" }, { firstName: "Bo", lastName: "Lee" }), { firstName: "Bo", lastName: "Lee" });
  assert.match(engine.flatten({ display_name: "Karla Ingersoll", headline: "PM" }), /Karla Ingersoll/);
  assert.equal(engine.pickRemembered([{ li_id: "1", fetched_at: "2026-12-10", facts: { who: {}, facts: { mainApp: "HB", certifications: ["HB"] } } }], { app: "HB" }, [], new Set()).length, 0);
});

test("the rest of Bullhorn: only people certified in the job's own app are read", function () {
  const job = { app: "MyChart", apps: ["MyChart", "Cadence"] };
  assert.equal(engine.ungradedFit({ custom_text1: "Cadence, Epic MyChart", custom_text2: "" }, job), true);
  assert.equal(engine.ungradedFit({ custom_text1: "Cadence", custom_text2: "MyChart" }, job), true);
  assert.equal(engine.ungradedFit({ custom_text1: "Cadence, Prelude", custom_text2: null }, job), false);
  assert.equal(engine.ungradedFit({ custom_text1: null, custom_text2: null }, job), false);
});

test("a remembered profile read for another job's app can't vouch for build in this one", function () {
  const row = function (facts) { return { li_id: "9", fetched_at: new Date().toISOString(), facts: { who: { firstName: "Ann", lastName: "Lee" }, facts: facts } }; };
  const base = { certifications: ["MyChart"], mainApp: "Willow", lastHandsOnBuild: "current", epicAlumni: true, epicRole: "implementation", currentType: "consultant_w2" };
  const job = { app: "MyChart", role: "analyst" };
  const old = engine.pickRemembered([row(base)], job, [], new Set())[0];
  assert.equal(old.band, "B");
  assert.match(old.facts.ask[0], /hands-on MyChart build/);
  const fresh = engine.pickRemembered([row(Object.assign({ forApp: "MyChart" }, base))], job, [], new Set())[0];
  assert.equal(fresh.band, "A");
});

test("K105 Bella reads the job's fields and every team note on the opportunity, not only the description", function () {
  const txt = engine.jobText({ id: 9, title: "MyChart Analyst", client_name: "Overlake", description: "<p>Build</p>", public_description: "Build", custom_text1: "MyChart", years_required: 3, on_site: "Remote", num_openings: 0,
    notes: [{ action: "Client Call", comments_text: "Amy wants <b>Pacific hours</b>", date_added: Date.UTC(2026, 11, 17, 18), commenting_person_name: "Peter" }, { action: "Email", comments_text: "x".repeat(2000) }] }, "MyChart must be primary");
  assert.match(txt, /RACHEL'S MUST-HAVES: MyChart must be primary/);
  assert.match(txt, /JOB FIELDS:\nRequired Epic certifications: MyChart\nMinimum years: 3\nOnsite or remote: Remote/);
  assert.doesNotMatch(txt, /Openings|Start:/); // empty fields are left out
  assert.match(txt, /WHAT OUR TEAM WROTE[\s\S]*- 2026-12-17, Client Call, Peter: Amy wants Pacific hours/);
  assert.ok(txt.indexOf("x".repeat(701)) < 0); // one long note can't crowd out the rest
  assert.doesNotMatch(txt, /PUBLIC POSTING/); // same as the description
  assert.doesNotMatch(engine.jobText({ id: 9, title: "T", description: "d" }), /WHAT OUR TEAM WROTE|JOB FIELDS/);
});

test("K108 a Recruiter search body becomes a regular LinkedIn search: titles fold into the keywords", function () {
  assert.deepEqual(engine.classicBody({ network_distance: [1], keywords: 'Epic AND ("MyChart")', job_title: [{ name: "MyChart Analyst" }, { name: 'Epic "Consultant"' }] }),
    { keywords: 'Epic AND ("MyChart") AND ("MyChart Analyst" OR "Epic Consultant")', network_distance: [1] });
  assert.deepEqual(engine.classicBody({ keywords: "Epic AND MyChart" }), { keywords: "Epic AND MyChart" });
  assert.deepEqual(engine.classicBody({ recruiting_activity: [{}] }), { keywords: "" });
});

test("K108 when Recruiter search fails, the same search goes through regular LinkedIn, and Recruiter is left alone for 30 minutes", async function () {
  let t = 1000; const calls = [], state = { offUntil: 0, why: "" };
  let recruiterWorks = false;
  const ask = engine.searchRoad({ state: state, now: function () { return t; }, explain: function (e) { return "why: " + e.message; },
    recruiter: async function (body, cursor) { calls.push(["recruiter", cursor]); if (!recruiterWorks) throw new Error("500"); return { items: [{ id: "r" }], next_cursor: "rc" }; },
    classic: async function (body, cursor) { calls.push(["classic", body.keywords, cursor]); return { items: [{ id: "c" }], next_cursor: "cc" }; } });
  const a1 = await ask({ keywords: "Epic", job_title: [{ name: "Analyst" }] }, null, null);
  assert.equal(a1.via, "classic"); assert.equal(a1.data.items[0].id, "c");
  assert.equal(state.why, "why: 500");
  assert.deepEqual(calls, [["recruiter", null], ["classic", 'Epic AND ("Analyst")', null]]);
  // Next page, and the next job: no more Recruiter calls while it is closed; the classic cursor carries on.
  await ask({ keywords: "Epic" }, "cc", "classic");
  assert.deepEqual(calls[2], ["classic", "Epic", "cc"]); assert.equal(calls.length, 3);
  // A Recruiter cursor from before the switch is never handed to the other search.
  await ask({ keywords: "Epic" }, "rc", "recruiter");
  assert.deepEqual(calls[3], ["classic", "Epic", null]);
  // After 30 minutes Recruiter is tried again, and used when it works; a classic cursor isn't handed to it.
  t += 30 * 60 * 1000; recruiterWorks = true;
  const back = await ask({ keywords: "Epic" }, "cc", "classic");
  assert.equal(back.via, "recruiter"); assert.deepEqual(calls[4], ["recruiter", null]);
});

test("K108 a failure on the road it ends on is still an error, and the list says which road was used", async function () {
  const ask = engine.searchRoad({ state: { offUntil: 0, why: "" }, recruiter: async function () { throw new Error("500"); }, classic: async function () { const e = new Error("429"); e.rateLimited = true; throw e; } });
  await assert.rejects(ask({ keywords: "x" }), /429/);
  const note = engine.doneNote({ people: [], job: { app: "MyChart" }, stats: { linkedin: { found: 40, skipped: 30, read: 5, via: "classic", viaWhy: "your Recruiter seat is signed out" } } });
  assert.match(note, /^Recruiter search isn't working \(your Recruiter seat is signed out\), so these came from regular LinkedIn search\. LinkedIn: 40 found/);
});

test("K113 the firm watch keeps people who work at the firm now, by their current role or, failing that, their headline", function () {
  const fw = require("./firm-watch"), firms = require("./firms"), ever = firms.FIRMS.find(function (f) { return f.key === "evergreen"; });
  assert.equal(fw.worksAt({ current_positions: [{ role: "Consultant", company: "Evergreen Healthcare Partners" }] }, ever), true);
  assert.equal(fw.worksAt({ headline: "Epic Consultant at Evergreen Healthcare Partners", current_positions: [{ role: "Analyst", company: "EvergreenHealth" }] }, ever), false);
  assert.equal(fw.worksAt({ headline: "Principal Consultant | Evergreen Healthcare Partners" }, ever), true);
  assert.equal(fw.worksAt({ headline: "Analyst at EvergreenHealth" }, ever), false);
  assert.equal(firms.firmOf("Health Data Movers").key, "hdm"); assert.equal(firms.firmOf("Pivot Point Consulting, a Vaco company").tier, 2); assert.equal(firms.firmOf("Mayo Clinic"), null);
  const r = fw.rowOf({ id: 7, name: "Ann Lee, PMP", headline: "x", public_identifier: "ann lee", network_distance: "DISTANCE_1", current_positions: [{ role: "PM", company: "Evergreen Healthcare Partners" }] }, ever);
  assert.deepEqual([r.li_id, r.name, r.first, r.last, r.title, r.url, r.degree], ["7", "Ann Lee", "ann", "lee", "PM", "https://www.linkedin.com/in/ann%20lee", 1]);
});

test("K114 Bella knows when a job or its notes changed after she last read it", function () {
  const jb = require("./job-brief"), read = { at: "2026-12-18T12:00:00Z", mustHave: ["x"] };
  assert.equal(jb.stale(null, { notes: [] }), true); // never read
  assert.equal(jb.stale(read, { date_last_modified: Date.parse("2026-12-18T11:00:00Z"), notes: [{ date_added: Date.parse("2026-12-17T09:00:00Z") }] }), false);
  assert.equal(jb.stale(read, { date_last_modified: Date.parse("2026-12-18T13:00:00Z"), notes: [] }), true); // the job was edited
  assert.equal(jb.stale(read, { date_last_modified: 0, notes: [{ date_added: Date.parse("2026-12-18T12:30:00Z") }] }), true); // a new note
  assert.equal(jb.stale(read, { notes: null }), false); // notes unreadable: nothing to compare
  assert.match(jb.text({ id: 1, title: "T", description: "d", notes: null }), /could not be read just now/);
});

test("K114 everyone kept is checked against the job's must-haves: a clear miss is flagged on the card, never hidden", function () {
  assert.equal(engine.mustHaveText({ mustHave: [] }), ""); assert.equal(engine.mustHaveText({}), "");
  const txt = engine.mustHaveText({ mustHave: ["MyChart certification", " ", "3+ years of Epic experience"] });
  assert.match(txt, /THE JOB'S MUST-HAVES[\s\S]*- MyChart certification\n- 3\+ years of Epic experience$/);
  assert.match(txt, /nobody could tell from a profile[^\n]*is never a reason/);
  const a = { score: 90, band: "A", facts: { concerns: ["short stints"] } }, b = { score: 60, band: "B", facts: {} }, c = { score: 80, band: "A", facts: {} };
  const n = engine.flagMustHaves([a, b, c], new Map([[a, "certified in Cadence only, no MyChart"], [b, "1 year of Epic"]]));
  assert.equal(n, 2);
  assert.deepEqual([a.score, a.band, a.facts.concerns], [75, "B", ["Job must-have: certified in Cadence only, no MyChart", "short stints"]]);
  assert.deepEqual([b.score, b.band, b.facts.concerns], [45, "B", ["Job must-have: 1 year of Epic"]]);
  assert.deepEqual([c.score, c.band], [80, "A"]);
  assert.match(engine.doneNote({ people: [], job: { app: "MyChart" }, stats: { linkedin: { found: 10, mustMiss: 2 } } }), /2 flagged against the job's must-haves\. Kept 0/);
});

test("K116 the firm watch asks a different way each look, in turn", function () {
  const fw = require("./firm-watch"), f = { search: '"Evergreen Healthcare Partners"' };
  assert.equal(fw.queryFor(f, 0), '"Evergreen Healthcare Partners" AND Epic');
  assert.equal(fw.queryFor(f, 1), '"Evergreen Healthcare Partners"');
  assert.equal(fw.queryFor(f, fw.ANGLES.length), fw.queryFor(f, 0));
  assert.equal(new Set(fw.ANGLES).size, fw.ANGLES.length);
});

test("K117 open to work is read from LinkedIn's own flag and kept only while it is fresh", function () {
  assert.equal(engine.isOpen({ is_open_to_work: true }), true);
  assert.equal(engine.isOpen({}, { is_recently_open_to_work: true }), true);
  assert.equal(engine.isOpen({ is_open_to_work: false }, null, { is_open_to_work: "yes" }), false);
  assert.equal(engine.isOpen(), false);
  const row = function (when, open) { return { li_id: "9", fetched_at: when, facts: { who: { firstName: "Ann", lastName: "Lee", openToWork: open }, facts: { forApp: "MyChart", certifications: ["MyChart"], mainApp: "MyChart", epicAlumni: true, epicRole: "implementation", currentType: "consultant_w2" } } }; };
  const job = { app: "MyChart", role: "analyst" }, pick = function (r) { return engine.pickRemembered([r], job, [], new Set())[0]; };
  assert.equal(pick(row(new Date().toISOString(), true)).openToWork, true);
  assert.equal(pick(row(new Date(Date.now() - 45 * 864e5).toISOString(), true)).openToWork, false); // seen six weeks ago: not repeated
  assert.equal(pick(row(new Date().toISOString(), undefined)).openToWork, false);
  assert.match(engine.doneNote({ people: [], job: { app: "MyChart" }, stats: { linkedin: { found: 10, openToWork: 3 } } }), /3 open to work\. Kept 0/);
  // A regular-search body can't carry the filter, so that search is skipped there, not run unfiltered.
  assert.deepEqual(engine.classicBody({ spotlights: ["OPEN_TO_WORK"], keywords: "Epic" }), { keywords: "Epic" });
});

test("K117 the open-to-work filter counts only when LinkedIn's totals show it filtered", function () {
  const ok = require("./firm-watch").filterWorked;
  assert.equal(ok(60, 830), true); assert.equal(ok(0, 830), true);
  assert.equal(ok(830, 830), false); assert.equal(ok(700, 830), false); // ignored: the plain results came back
  assert.equal(ok(undefined, 830), false); assert.equal(ok(60, null), false); assert.equal(ok(null, null), false); assert.equal(ok(0, 0), false);
});

test("K119 consultants move about every six months: the start of their current role says when to be in front of them", function () {
  const fw = require("./firm-watch"), now = Date.parse("2026-12-18T12:00:00Z");
  for (const [v, want] of [["2026-08-01", "2026-08-01"], ["2026-08", "2026-08-01"], ["Aug 2026", "2026-08-01"], ["August 2026", "2026-08-01"], ["8/2026", "2026-08-01"], ["8/15/2026", "2026-08-01"], [{ year: 2026, month: 8 }, "2026-08-01"], ["2026", "2026-01-01"], ["Present", null], ["", null], [null, null], ["13/2026", null]])
    assert.equal(fw.startOf(v), want, JSON.stringify(v));
  // The newest role without an end date is the one they're on now.
  assert.equal(fw.currentStart({ work_experience: [{ company: "Evergreen", started_on: "2019-03" }, { company: "Evergreen - client", start: "2026-07" }, { company: "Old", start: "2026-09", end: "2026-10" }] }), "2026-07-01");
  assert.equal(fw.currentStart({ headline: "x" }), null);
  // Four and a half months in: six months is January, which is soon.
  assert.deepEqual(fw.rollOff("2026-07-01", now), { months: 5, freeAround: "2027-01-01", soon: true });
  assert.deepEqual(fw.rollOff("2026-11-01", now), { months: 1, freeAround: "2027-05-01", soon: false });
  // A start years back is tenure at the firm, not an engagement: nothing is claimed.
  assert.equal(fw.rollOff("2019-03-01", now), null); assert.equal(fw.rollOff(null, now), null); assert.equal(fw.rollOff("2027-03-01", now), null);
  assert.match(require("./epic-apps").GUIDE, /move engagements about every six months/);
});
