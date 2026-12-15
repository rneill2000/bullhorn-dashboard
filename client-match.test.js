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
