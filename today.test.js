"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const el = () => ({ style: {}, appendChild() {}, textContent: "" });
const ctx = { window: {}, document: { createElement: el, head: el(), getElementById: () => null, addEventListener() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} };
vm.runInNewContext(fs.readFileSync(require("node:path").join(__dirname, "public/today.js"), "utf8"), ctx);
const people = ctx.window.TD.people;

test("K106 Today is one card per person: a reply, an email and a text to the same person are steps on one card", () => {
  const d = { replies: [{ id: 1, name: "Krystal Keys" }, { id: 2, name: "Hugo Moran" }],
    tasks: [{ id: 5, kind: "email", name: "Krystal  keys", to: "k@x.com" }, { id: 6, kind: "text", name: "Krystal Keys, PMP", to: "555" }, { id: 7, kind: "nudge", name: "#457" }] };
  const g = people(d, {});
  assert.equal(g.length, 2);
  assert.deepEqual(Array.from(g[0].steps, (s) => (s.reply ? "reply" : s.task.kind)), ["reply", "email", "text"]);
  assert.equal(g[0].replied, false);
  assert.equal(g[1].steps.length, 1);
});

test("K106 a reply already sent is not asked for again; someone with nothing left is off Today", () => {
  const d = { replies: [{ id: 1, name: "Krystal Keys" }, { id: 2, name: "Hugo Moran" }], tasks: [{ id: 5, kind: "email", name: "Krystal Keys", to: "k@x.com" }] };
  const g = people(d, { 1: { sent: true }, 2: { sent: true } });
  assert.equal(g.length, 1);
  assert.equal(g[0].replied, true);
  assert.deepEqual(Array.from(g[0].steps, (s) => (s.reply ? "reply" : s.task.kind)), ["email"]);
});

test("K106 an email task with nobody's reply still gets its own card", () => {
  const g = people({ replies: [], tasks: [{ id: 9, kind: "email", name: "Marie Bai", to: "m@x.com" }] }, {});
  assert.equal(g.length, 1); assert.equal(g[0].head, undefined);
});

test("K113 the firm list on Today shows who is new, who is in Bullhorn, who was messaged, and never invites contact with a DNU", () => {
  ctx.window.esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); // the page's own escaper
  const html = ctx.window.TD.firmPeople([
    { name: "Mia Stone", title: "MyChart Consultant", location: "Madison, WI", url: "https://www.linkedin.com/in/mia-stone", fresh: true, candidate_id: 9301, bh_status: "Active", messaged: "#328", degree: 1, open_to_work: true },
    { name: "Dan Ruiz", headline: "HB Analyst <script>", url: "javascript:alert(1)", dnu: true, candidate_id: 9302, bh_status: "DNU", open_to_work: true },
    { name: "", headline: "Epic Consultant at Medix" }]);
  assert.match(html, /Mia Stone ↗/); assert.match(html, />New</); assert.match(html, /In Bullhorn · Active/); assert.match(html, /Messaged for #328/); assert.match(html, /1st connection/);
  assert.equal((html.match(/Open to work/g) || []).length, 1); // shown for Mia, never as an invitation to contact a DNU
  assert.match(html, /DNU: do not contact/); assert.doesNotMatch(html, /javascript:|<script>/);
  assert.match(html, /Name hidden by LinkedIn/);
  const roll = ctx.window.TD.firmPeople([{ name: "Ann Lee", title: "Epic Consultant", roll: { months: 5, freeAround: "2027-01-01", soon: true } }, { name: "Bo Diaz", roll: { months: 0, freeAround: "2027-06-01", soon: false } }, { name: "Cy Fox", dnu: true, roll: { months: 5, freeAround: "2027-01-01", soon: true } }]);
  assert.match(roll, /5 months in this role · six months is Jan 2027/); assert.match(roll, /Just started this role · six months is Jun 2027/);
  assert.equal((roll.match(/six months is/g) || []).length, 2); // never on a DNU
  assert.match(ctx.window.TD.firmPeople(null), /Loading/);
});
