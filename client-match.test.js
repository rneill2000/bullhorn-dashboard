const test = require("node:test");
const assert = require("node:assert");
const { matchClient, clientConflict } = require("./client-match");

const CLIENTS = ["Skagit Regional Health", "Doret Consulting", "Xtensys", "Maine Health", "Luminis Health Anne Arundel Medical Center",
  "UnityPoint Health", "CHRISTUS Health", "Overlake Medical Center", "Northeast Georgia Medical Center, Inc.", "Deaconess Health System, Inc.",
  "Meritus Medical Center, Inc.", "Carle Health", "Temple Health", "Memorial Hermann Health System", "Jefferson Health", "SSM Health",
  "Lurie Children's", "ChristianaCare", "Abbott", "Beth Israel Lahey Hospital"].map((name, i) => ({ id: i + 1, name }));

const m = (e) => { const r = matchClient(e, CLIENTS); return r && r.strength + ":" + r.client; };

test("exact and near-exact client names match", () => {
  assert.equal(m("ChristianaCare"), "match:ChristianaCare");
  assert.equal(m("Christiana Care Health System"), "match:ChristianaCare");
  assert.equal(m("UnityPoint Health - Des Moines"), "match:UnityPoint Health");
  assert.equal(m("CHRISTUS Health"), "match:CHRISTUS Health");
  assert.equal(m("Memorial Hermann"), "match:Memorial Hermann Health System");
  assert.equal(m("Xtensys Inc"), "match:Xtensys");
  assert.equal(m("Ann & Robert H. Lurie Children's Hospital of Chicago"), "match:Lurie Children's");
  assert.equal(m("Luminis Health"), "maybe:Luminis Health Anne Arundel Medical Center");
});

test("related but different orgs are 'maybe', not a hard match", () => {
  assert.equal(m("Beth Israel Deaconess Medical Center"), "maybe:Beth Israel Lahey Hospital");
  assert.equal(m("Temple University Hospital"), "match:Temple Health"); // TUH is Temple Health's flagship
});

test("the #457 six are not at clients", () => {
  for (const e of ["Baylor Scott & White Health", "Trinity Health", "Roshal Health", "Yale New Haven Health", "CSI Companies",
    "Optimum Healthcare IT", "Accenture", "Endeavor Health", "PeaceHealth", "Self-employed", "MedStar Health"]) {
    assert.equal(m(e), null, e);
  }
});

test("conflict says employee vs contract", () => {
  assert.deepEqual(
    clientConflict([{ title: "Epic HB Analyst", company: "ChristianaCare" }], CLIENTS),
    { client: "ChristianaCare", clientId: 18, strength: "match", employer: "ChristianaCare", how: "employee" });
  assert.equal(clientConflict([{ title: "HB Consultant", company: "SSM Health", employmentType: "Contract" }], CLIENTS).how, "contract");
  assert.equal(clientConflict([{ title: "x", company: "Trinity Health" }], CLIENTS), null);
});

test("K87 a client is recognized by the name on its signed agreement", () => {
  const m = require("./client-match"), f = m.fromAgreement;
  assert.deepEqual(["Exact Sciences MSA 2025", "MSA - MaineHealth", "CHRISTUS Health MSA 2024 (WTC)", "MSA Northeast Georgia Medical Center", "Staffing renewal", "MSA 2026"].map(f), ["Exact Sciences", "MaineHealth", "CHRISTUS Health", "Northeast Georgia Medical Center", "", ""]);
  const clients = [{ name: "Abbott" }, { name: "Maine Health" }, { name: "Exact Sciences", of: "Abbott" }, { name: "MaineHealth", of: "Maine Health" }];
  assert.deepEqual(m.clientConflict([{ title: "Senior Program Manager", company: "Exact Sciences" }], clients), { client: "Abbott", clientId: null, strength: "match", employer: "Exact Sciences", how: "employee" });
  assert.equal(m.matchClient("MaineHealth", clients).strength, "match");
});

test("K101 a consultant on contract at a client is fine; the client's own employee is not; a 'consultant' title alone waits for Rachel", () => {
  const C = ["ChristianaCare"], how = (p, kind) => clientConflict([Object.assign({ company: "ChristianaCare" }, p)], C, kind).how;
  assert.equal(how({ title: "Epic HB Analyst" }), "employee");
  assert.equal(how({ title: "Epic HB Analyst", employmentType: "Contract" }), "contract");
  assert.equal(how({ title: "Sr PM", employmentType: "Freelance" }), "contract");
  assert.equal(how({ title: "Nurse Consultant, Clinical Informatics", employmentType: "Full-time" }), "employee", "a hospital's own 'consultant' is staff");
  assert.equal(how({ title: "Epic Consultant" }), "unclear"); assert.equal(how({ title: "Epic HB Analyst" }, "independent_1099"), "unclear");
  assert.equal(how({ title: "Director of IT", employmentType: "Full-time" }, "independent_1099"), "employee", "what LinkedIn says about that job wins over Bella's reading of the person");
  assert.equal(clientConflict([{ title: "Epic Consultant", company: "ChristianaCare", employmentType: "Contract" }, { title: "Manager", company: "ChristianaCare", employmentType: "Full-time" }], C).how, "employee", "the strictest current job wins");
  const o = require("./sourcing-overlap"), row = (role, extra) => o.overlapFor(Object.assign({ overlapStatus: "clear", reviewStatus: "approved", firstName: "A", lastName: "B", currentRoles: [Object.assign({ company: "ChristianaCare" }, role)] }, extra), { clients: C });
  const on = row({ title: "Sr PM", employmentType: "Contract" });
  assert.deepEqual([o.blocked(on), on.clientFlag], [false, null]); assert.match(on.reasons[0], /On contract at ChristianaCare[\s\S]*fine to recruit/);
  const unsure = row({ title: "Epic Consultant" });
  assert.deepEqual([o.blocked(unsure), unsure.clientFlag], [false, "maybe"], "not dropped, but locked"); assert.match(unsure.reasons[0], /confirm they aren't the client's employee before approving/);
  assert.equal(o.readyToMessage({ reviewStatus: "approved" }, unsure), false, "can't be messaged until Rachel confirms");
  assert.equal(row({ title: "Epic Consultant" }, { clientOk: true }).clientFlag, null); assert.match(row({ title: "Epic Consultant" }, { clientOk: true }).reasons[0], /Rachel confirmed they're a consultant/);
  assert.equal(o.blocked(row({ title: "Sr PM" })), true); assert.equal(o.blocked(row({ title: "Nurse Consultant", employmentType: "Full-time" })), true);
  const { rulesOut } = require("./blurb-triage"), ctx = { clients: C, clientConflict, onList: new Set() };
  assert.equal(rulesOut({ headline: "PM", current_positions: [{ role: "Project Manager", company: "ChristianaCare" }] }, ctx), "works at a current client");
  assert.equal(rulesOut({ headline: "PM", current_positions: [{ role: "Epic Consultant", company: "ChristianaCare" }] }, ctx), null, "read first, then locked for Rachel");
  assert.deepEqual(["DNU", "do not use", " Do Not Contact ", "DNU - per client", "Do Not Use (DNU)", "Active", "Undue", "", null].map(o.neverContact), [true, true, true, true, true, false, false, false, false]);
});
