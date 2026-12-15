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

test("candidates not yet in Bullhorn show only when the thread is about a job, and are never auto-answered", function () {
  const job = [{ sender: "Rachel Neill", text: "I have a Beaker PM contract role in Maine" }, { sender: "Someone", text: "Tell me more!" }];
  const t = Object.assign({}, base, { relationship: "unknown", autoReplyOn: true, lastSender: "Someone", messages: job });
  assert.equal(c.columnFor(t), "needs_you");
  assert.match(c.needsYouReason(t), /not in Bullhorn yet/);
});

test("personal chats, client contacts and leads never show", function () {
  const personal = [{ sender: "Rachel Neill", text: "Had such a lovely chat with Kim" }, { sender: "Amy Miller", text: "Aww I love that, she's awesome" }];
  assert.equal(c.columnFor(Object.assign({}, base, { relationship: "unknown", lastSender: "Amy Miller", messages: personal })), null);
  assert.equal(c.columnFor(Object.assign({}, base, { relationship: "lead", lastSender: "X", messages: [{ text: "Epic consulting?" }] })), null);
  assert.equal(c.columnFor(Object.assign({}, base, { relationship: "client_contact", lastSender: "Terri Couts", messages: [{ text: "Epic" }] })), null);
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
