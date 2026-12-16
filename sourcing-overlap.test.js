const test = require("node:test");
const assert = require("node:assert");
const { overlapFor, readyToMessage, normLinkedIn } = require("./sourcing-overlap");

test("unchecked by default", () => {
  assert.equal(overlapFor({}).status, "unchecked");
});

test("recorded LinkedIn check is used", () => {
  const o = overlapFor({ overlapStatus: "team_touched", overlapDetail: "Suzie InMailed 6/24 for UPH, no reply" });
  assert.equal(o.status, "team_touched");
  assert.deepEqual(o.reasons, ["Suzie InMailed 6/24 for UPH, no reply"]);
});

test("Bullhorn submission on this job beats a clear check", () => {
  const o = overlapFor({ candidateId: 5705, overlapStatus: "clear" },
    { submissions: [{ candidateId: 5705, status: "Unavailable", sendingUser: "Melissa" }] });
  assert.equal(o.status, "on_job");
  assert.match(o.reasons[0], /Unavailable, Melissa/);
});

test("outreach on another job marks team touched, matched by LinkedIn URL", () => {
  const o = overlapFor({ linkedinUrl: "https://www.linkedin.com/in/Abc/?x=1", overlapStatus: "clear" },
    { otherOutreach: [{ linkedinUrl: "https://www.linkedin.com/in/abc", jobTitle: "UPH HB", stage: "reached_out", by: "Suzie", at: "2026-06-24T10:00:00Z" }] });
  assert.equal(o.status, "team_touched");
  assert.equal(o.reasons[0], "Dashboard: reached_out for UPH HB by Suzie (2026-06-24)");
});

test("on_job is never downgraded", () => {
  const o = overlapFor({ candidateId: 1, overlapStatus: "on_job" }, { otherOutreach: [{ candidateId: 1, jobId: 9 }] });
  assert.equal(o.status, "on_job");
});

test("ready to message needs approval and no one on the job", () => {
  assert.equal(readyToMessage({ reviewStatus: "approved" }, { status: "team_touched" }), true);
  assert.equal(readyToMessage({ reviewStatus: "approved" }, { status: "on_job" }), false);
  assert.equal(readyToMessage({ reviewStatus: "pending" }, { status: "clear" }), false);
});

test("normLinkedIn", () => {
  assert.equal(normLinkedIn("https://LinkedIn.com/in/x/?a=b"), "https://linkedin.com/in/x");
});

test("Date objects from Postgres format as a day", () => {
  const o = overlapFor({ candidateId: 2 }, { otherOutreach: [{ candidateId: 2, jobTitle: "X", at: new Date("2026-06-24T15:00:00Z") }] });
  assert.match(o.reasons[0], /\(2026-06-24\)$/);
});

test("current-client employees are a hard stop", () => {
  const ctx = { clients: [{ id: 341, name: "ChristianaCare" }, { id: 421, name: "Beth Israel Lahey Hospital" }] };
  const o = overlapFor({ currentRoles: [{ title: "Epic HB Analyst", company: "ChristianaCare" }], overlapStatus: "clear" }, ctx);
  assert.equal(o.status, "client");
  assert.match(o.reasons[0], /current client/);
  assert.equal(readyToMessage({ reviewStatus: "approved" }, o), false);
  const maybe = overlapFor({ company: "Beth Israel Deaconess Medical Center", overlapStatus: "clear" }, ctx);
  assert.equal(maybe.status, "clear");
  assert.equal(maybe.clientFlag, "maybe");
  assert.match(maybe.reasons[0], /confirm before approving/);
});

test("no reply from the team means try again; 1st-degree goes through Rachel's LinkedIn", () => {
  const a = overlapFor({ overlapStatus: "team_touched", overlapDetail: "Suzie InMailed 6/24 for UPH. No reply.", liDegree: 1 });
  assert.deepEqual(a.retouch, { channel: "personal" });
  const b = overlapFor({ overlapStatus: "team_touched", overlapDetail: "Jen InMailed 8/10; they declined." });
  assert.equal(b.retouch, null);
  const c = overlapFor({ overlapStatus: "team_touched", overlapDetail: "Suzie InMailed 7/10, no response yet", liDegree: 2 });
  assert.deepEqual(c.retouch, { channel: "recruiter" });
});

test("K69 a LinkedIn person is tied to Bullhorn only by profile link or employer, never by name alone", () => {
  const { bullhornMatch } = require("./sourcing-overlap");
  const c = [{ id: 7, firstName: "Liz", lastName: "Brown", company: "Ellit Groups", links: ["liz-brown-1"] }];
  assert.deepEqual(bullhornMatch({ firstName: "Liz", lastName: "Brown", publicLinkedinUrl: "https://www.linkedin.com/in/Liz-Brown-1/" }, c), { id: 7 });
  assert.deepEqual(bullhornMatch({ firstName: "Liz A.", lastName: "Brown, PMP", company: "Ellit Groups" }, c), { id: 7 });
  assert.deepEqual(bullhornMatch({ firstName: "Liz", lastName: "Brown", company: "Nordic" }, c), { maybe: true });
  assert.deepEqual(bullhornMatch({ firstName: "Li", lastName: "Brown", company: "Ellit Groups" }, c), { maybe: false });
  assert.deepEqual(bullhornMatch({ firstName: "Liz", lastName: "Brown", company: "Ellit Groups" }, c.concat(Object.assign({}, c[0], { id: 8 }))), { maybe: true });
});

test("K69 recent Bullhorn outreach for other jobs shows who, what and when, newest first", () => {
  const o = require("./sourcing-overlap").overlapFor({ candidateId: 7, overlapStatus: "clear" }, { teamTouches: [{ candidateId: 7, what: "Reached Out", at: Date.UTC(2026, 10, 1) }, { candidateId: 7, what: "Candidate", jobTitle: "Epic Access Analyst", by: "Jen", at: Date.UTC(2026, 11, 15) }, { candidateId: 8, what: "x", at: 1 }] });
  assert.equal(o.status, "team_touched"); assert.deepEqual(o.reasons, ["Bullhorn: Candidate for Epic Access Analyst, Jen (2026-12-15)", "Bullhorn: Reached Out (2026-11-01)"]);
});

test("K73 credentials in a LinkedIn name don't hide someone the team is already working for this job", () => {
  const { bullhornMatch, surname } = require("./sourcing-overlap");
  for (const [a, b] of [["Stellmacher PMP", "stellmacher"], ["Garvin, Mental Health Professional, MA", "garvin"], ["Strickland MBA PMP", "strickland"], ["O'Neil-Ray", "o'neil-ray"], ["de la Cruz", "de la cruz"], ["BURT", "burt"], ["VAN DAM", "van dam"], ["Ma", "ma"]]) assert.equal(surname(a), b);
  const c = [{ id: 6595, firstName: "Kelly", lastName: "Stellmacher", company: "Old Co", onJob: true }];
  assert.deepEqual(bullhornMatch({ firstName: "Kelly", lastName: "Stellmacher PMP", company: "Incisive" }, c), { id: 6595 });
  assert.deepEqual(bullhornMatch({ firstName: "Kelly", lastName: "Stellmacher PMP", company: "Incisive" }, [Object.assign({}, c[0], { onJob: false })]), { maybe: true });
});
