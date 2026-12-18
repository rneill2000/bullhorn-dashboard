"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("./resumes");

test("K93 finds the file in a message whatever it's called, and leaves pictures and expired files", () => {
  assert.deepEqual(r.filesOf({ attachments: [{ id: "1", filename: "Dana CV.docx" }, { id: "2", mimetype: "application/pdf" }, { id: "3", type: "img", mimetype: "image/png" }, { id: "4", filename: "x.pdf", is_unavailable: true }] }).map(f => f.name), ["Dana CV.docx", "Resume.pdf"]);
  assert.deepEqual(r.filesOf({}), []);
});
test("K93 an emailed contract or invoice isn't treated as a resume", () => {
  assert.ok(r.likely("Artis_Resume_2026.pdf", "Hello")); assert.ok(r.likely("chris.pdf", "My resume for the Epic role")); assert.ok(r.likely("Résumé.docx", ""));
  for (const n of ["MSA_2026.pdf", "Invoice 22 resume services.pdf", "SOW.docx", "logo.png"]) assert.equal(r.likely(n, "resume"), false, n);
});
test("K93 only blanks are filled; a description someone wrote stays; a LinkedIn one gets the resume added", () => {
  const f = { email: "new@x.co", phone: "608-555-0101", title: "PM", company: "Acme", city: "Madison", state: "WI" };
  assert.deepEqual(r.blanks({ email: "old@x.co", mobile: "1", occupation: "Lead", companyName: "Z", customText8: "A", customText9: "IA", description: "Jen's notes" }, f, "text"), {});
  const up = r.blanks({ description: "About them<br><br>From LinkedIn, 2026-12-16." }, f, "Line 1\n<script>"); assert.equal(up.email, "new@x.co"); assert.equal(up.mobile, "608-555-0101"); assert.equal(up.customText9, "WI"); assert.match(up.description, /^About them[\s\S]*<b>Resume<\/b><br>Line 1<br>&lt;script&gt;$/);
});
test("K93 the recruiter's email says who, which job and how to reach them, and a resume can't put code in it", () => {
  const m = r.mail({ name: "Jennifer Hemming" }, { email: "d@x.co", phone: "1", certifications: ["PMP"], summary: "<img src=x>" }, { name: "Dana Lee", person: 9, url: "javascript:alert(1)", job: { id: 328, title: "Rev Cycle PM", client: "Maine Health", urgent: true } });
  assert.equal(m.subject, "Resume: Dana Lee, Rev Cycle PM (#328)"); assert.match(m.body.content, /Hi Jennifer,[\s\S]*Maine Health[\s\S]*urgent[\s\S]*d@x\.co[\s\S]*PMP/); assert.doesNotMatch(m.body.content, /<img|javascript:/);
});

test("K109 a resume only goes to the recruiter when it shows the job's application", () => {
  const hugo = { title: "Epic PB Application Analyst", certifications: ["Epic Professional Billing (PB) Administration"], summary: "Currently an Epic PB Application Analyst supporting PB security, charge review workqueues.", history: [{ title: "Epic PB Application Analyst" }] };
  assert.equal(r.showsApp(hugo, "Resolute HB"), false);
  assert.equal(r.showsApp(hugo, "Resolute PB (Professional Billing)"), true);
  assert.equal(r.showsApp({ title: "Epic Analyst, PB/HB" }, "Resolute HB"), true); // unclear goes to the recruiter
  assert.equal(r.showsApp({ summary: "Built dashboards" }, "HB"), false); // "hb" inside a word doesn't count
  assert.equal(r.showsApp({ certifications: ["Epic MyChart"] }, "MyChart"), true);
  assert.equal(r.showsApp({ summary: "My Chart build" }, "MyChart"), true);
  assert.equal(r.showsApp({ summary: "Willow inpatient pharmacy build" }, "MyChart"), false);
  assert.equal(r.showsApp(hugo, ""), null);
});

test("K109 the note to the recruiter says how the resume came in", () => {
  const m = r.mail({ name: "Suzie Hall" }, {}, { name: "Dana Lee", person: 9, replied: true, job: { id: 457, title: "HB Analyst", client: "ChristianaCare" } });
  assert.match(m.body.content, /Dana replied to our LinkedIn message and sent a resume for HB Analyst at ChristianaCare \(#457\)/);
});
