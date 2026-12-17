"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("./bullhorn-log");

test("K89 a new record carries the whole profile in the team's fields, and a profile can't put code in Bullhorn", () => {
  const r = b.record({ first_name: "Richard", last_name: "O-Godson, PMP MBA", title: "Senior Project Manager", company: "Penn Medicine", location: "Denver, Colorado, United States", certs: "Epic HIM", url: "https://www.linkedin.com/in/richard-og/?x=1", email: "r@x.co", phone: "608-555-0100",
    ai_read: { summary: "<script>x</script> Rev cycle PM", history: [{ title: "PM", company: "CHOP", from: "2022", to: "2024" }] } });
  assert.deepEqual([r.name, r.status, r.source, r.owner.id, r.companyURL, r.customText8, r.customText9, r.email, r.mobile], ["Richard O-Godson", "Not Screened", "LinkedIn", 12, "https://www.linkedin.com/in/richard-og", "Denver", "CO", "r@x.co", "608-555-0100"]);
  assert.deepEqual(r.customText3, ["PM"]); assert.match(r.description, /Epic certifications: Epic HIM[\s\S]*2022–2024: PM, CHOP/); assert.doesNotMatch(r.description, /<script/);
  assert.deepEqual(b.place("Greater Chicago Area"), {}); assert.deepEqual(b.place("Madison, WI"), { city: "Madison", state: "WI" });
});

test("K89 the right record by LinkedIn link, email or employer; a bare name is a question; a different LinkedIn is someone else", () => {
  const p = { first_name: "Ann", last_name: "Lee", company: "Acme Health", url: "https://www.linkedin.com/in/ann-lee" }, R = (o) => Object.assign({ id: 7, firstName: "Ann", lastName: "Lee" }, o);
  assert.deepEqual(b.settle(p, [R({ companyURL: "linkedin.com/in/ann-lee" })], []), { id: 7 });
  assert.deepEqual(b.settle(p, [R({ companyName: "Acme Health" })], []), { id: 7 });
  assert.deepEqual(b.settle(Object.assign({ email: "A@x.co" }, p), [R({ email: "a@x.co" })], []), { id: 7 });
  assert.equal(b.settle(p, [R({ occupation: "PM" })], []).ask[0].id, 7);
  assert.deepEqual(b.settle(p, [R({ companyURL: "linkedin.com/in/ann-lee-999" })], []), {});
  assert.deepEqual(b.settle(p, [], [{ id: 3, firstName: "Ann", lastName: "Lee", clientCorporation: { name: "Acme Health" } }]), { contact: 3 });
  assert.deepEqual(b.settle(p, [], [{ id: 3, firstName: "Ann", lastName: "Lee", clientCorporation: { name: "Elsewhere" } }]), {});
});

test("K89 a hidden last name is read from the LinkedIn address only when it fits the initial", () => {
  const f = (a, l, u) => b.shown({ first_name: a, last_name: l, url: "https://www.linkedin.com/in/" + u }).last_name;
  assert.deepEqual([f("Jessica", "S.", "jessicasinke81"), f("Reena", "J.", "reenajogi"), f("Vanja", "M.", "vanjamedlin123"), f("Ann", "L.", "ann-lee-5b2c881a")], ["Sinke", "Jogi", "Medlin", "Lee"]);
  assert.deepEqual([f("Lynn", "S.", "lynn-s-318a006"), f("Elvina", "M.", "elvina-m-4b4b47191"), f("Tej", "E", "tej-e-815735166"), f("Amy", "K.", "amyrose22"), f("Kate", "Grimm", "katelgrimm")], ["S.", "M.", "E", "K.", "Grimm"]);
});
