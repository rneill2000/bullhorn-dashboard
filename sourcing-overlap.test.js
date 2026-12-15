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
