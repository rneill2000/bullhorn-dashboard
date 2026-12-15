const test = require("node:test");
const assert = require("node:assert");
const { classifyEmployment, competitorIn } = require("./employment");

test("competitor firms are flagged", () => {
  for (const c of ["Evergreen Healthcare Partners", "Incisive Health", "Medix", "Tegria", "Nordic Consulting", "Pivot Point Consulting", "PivotPoint"]) {
    assert.ok(competitorIn(c), c);
  }
  const e = classifyEmployment([{ title: "Epic HB Analyst", company: "Tegria", employmentType: "Full-time" }]);
  assert.equal(e.type, "competitor_consultant");
  assert.equal(e.label, "Consultant at Tegria");
});

test("Cisse: contract at a consulting firm", () => {
  const e = classifyEmployment([{ title: "Hospital Billing Consultant", company: "Optimum Healthcare IT", employmentType: "Contract" }]);
  assert.equal(e.type, "consultant");
  assert.equal(e.label, "Consultant · Optimum Healthcare IT");
});

test("Bonner: health system FTE who also consults", () => {
  const e = classifyEmployment([
    { title: "Certified Epic Hospital Billing Application Analyst", company: "Baylor Scott & White Health" },
    { title: "Senior Consultant; Epic Hospital Billing", company: "Peace Health System" },
  ]);
  assert.equal(e.type, "health_system_fte");
  assert.equal(e.label, "Full-time at Baylor Scott & White Health");
  assert.equal(e.detail, "also consults (Peace Health System)");
});

test("Nina: FTE at Trinity plus self-employed", () => {
  const e = classifyEmployment([
    { title: "Epic HB Expected Reimbursement Consultant", company: "Self-employed", employmentType: "Self-employed" },
    { title: "Epic HB Expected Reimbursement Contracts Analyst (FTE)", company: "Trinity Health" },
  ]);
  assert.equal(e.type, "health_system_fte");
  assert.equal(e.label, "Full-time at Trinity Health");
  assert.equal(e.detail, "also consults independently");
});

test("Lewis: contract with a health org is consulting", () => {
  const e = classifyEmployment([{ title: "Sr Epic Professional Billing Consultant", company: "Roshal Health", employmentType: "Contract" }]);
  assert.equal(e.type, "consultant");
});

test("Docusen: full-time at Accenture, Epic consulting on the side", () => {
  const e = classifyEmployment([
    { title: "Adv App/Cloud Supp & Eng Specialist", company: "Accenture", employmentType: "Full-time" },
    { title: "Epic HB Consultant", company: "Endeavor Health" },
  ]);
  assert.equal(e.type, "other_fte");
  assert.equal(e.label, "Full-time at Accenture");
  assert.equal(e.detail, "also Epic consulting (Endeavor Health)");
});

test("Healthcare IT firms are not health systems", () => {
  const e = classifyEmployment({ title: "Analyst", company: "Optimum Healthcare IT" });
  assert.notEqual(e.type, "health_system_fte");
});

test("nothing known", () => {
  assert.equal(classifyEmployment([]).type, "unknown");
});
