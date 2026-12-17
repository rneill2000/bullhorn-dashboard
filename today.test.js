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
