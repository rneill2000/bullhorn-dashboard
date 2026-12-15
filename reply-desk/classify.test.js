"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("./classify");

test("names from LinkedIn match the way Bullhorn stores them", function () {
  assert.equal(c.normalizeName("Mary Elizabeth Hernandez, PMP"), "mary elizabeth hernandez");
  assert.equal(c.normalizeName("🔆Kim Groshek"), "kim groshek");
  assert.equal(c.normalizeName("Tymn Neece - MT ASCP, MBA , FACHE"), "tymn neece");
  assert.equal(c.normalizeName("Dr. Andrew de Niese, PharmD, MBA"), "andrew de niese");
  assert.equal(c.normalizeName("Chantal Roaché, MHSA"), "chantal roache");
});

const base = { ownerName: "Rachel Neill", relationship: "candidate", autoReplyOn: false };

test("before auto-reply is switched on, every candidate reply lands on Rachel", function () {
  assert.equal(c.columnFor(Object.assign({}, base, { lastSender: "Stephanie A. Velez" })), "needs_you");
});

test("Rachel spoke last: waiting on them", function () {
  assert.equal(c.columnFor(Object.assign({}, base, { lastSender: "Rachel Neill" })), "waiting");
});

test("client contacts are sales and never show up", function () {
  assert.equal(c.columnFor(Object.assign({}, base, { relationship: "client_contact", lastSender: "Terri Couts" })), null);
});

test("strangers are never auto-answered", function () {
  const t = Object.assign({}, base, { relationship: "unknown", autoReplyOn: true, lastSender: "Someone" });
  assert.equal(c.columnFor(t), "needs_you");
  assert.match(c.needsYouReason(t), /Not in Bullhorn/);
});

test("with auto-reply on: routine goes to Claude, handoffs and ping rules go to Rachel", function () {
  const on = Object.assign({}, base, { autoReplyOn: true, lastSender: "Candidate" });
  assert.equal(c.columnFor(on), "handling");
  assert.equal(c.columnFor(Object.assign({}, on, { handoffReady: true })), "needs_you");
  assert.equal(c.columnFor(Object.assign({}, on, { pingReason: "Asked about rate" })), "needs_you");
});

test("closed wins", function () {
  assert.equal(c.columnFor(Object.assign({}, base, { closed: true, lastSender: "Candidate" })), "closed");
});
