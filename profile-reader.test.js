"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readProfile, profileFactors } = require("./profile-reader");

const NOW = new Date(2026, 11, 15);
const pad = "Summary of experience with Epic Resolute Hospital Billing build and configuration. ".repeat(6);

test("five 3-month engagements is a red flag", function () {
  const html = pad + [
    "Acme Health, HB Analyst, Jan 2025 - Mar 2025",
    "Beta Health, HB Analyst, Apr 2025 - Jun 2025",
    "Gamma Health, HB Analyst, Jul 2025 - Sep 2025",
    "Delta Health, HB Analyst, Oct 2025 - Dec 2025",
    "Echo Health, HB Analyst, Jan 2026 - Mar 2026",
  ].join("<br>");
  const r = readProfile(html, { now: NOW });
  assert.equal(r.shortStints, 5);
  assert.equal(r.shortStintRedFlag, true);
  assert.ok(profileFactors(r).score < 0);
});

test("short stints offset by two long ones are fine", function () {
  const html = pad + [
    "Mercy, HB Analyst, Jan 2019 - Dec 2021",
    "Allina, HB Analyst, Jan 2022 - Jun 2024",
    "Acme, HB Analyst, Jul 2024 - Sep 2024",
    "Beta, HB Analyst, Oct 2024 - Dec 2024",
    "Gamma, HB Analyst, Jan 2025 - Mar 2025",
  ].join("<br>");
  assert.equal(readProfile(html, { now: NOW }).shortStintRedFlag, false);
});

test("Epic alumni: plus, technical services noted, non-compete timing read from the dates", function () {
  const html = pad + "Epic Systems, Verona, WI — Technical Services, Resolute HB, Jun 2020 - Jun 2026<br>Go-live support lead at three go-lives. Build of charge router rules.";
  const r = readProfile(html, { now: NOW });
  assert.equal(r.epicEmployee, true);
  assert.equal(r.epicRole, "technical services");
  assert.equal(r.monthsSinceEpic, 6);
  assert.equal(r.inNonCompete, true);
  assert.match(r.flags.join(" "), /inside the 12-month non-compete/);
});

test("near the end of the non-compete is viable", function () {
  const html = pad + "Epic Systems, Verona, WI — Implementation, Jan 2018 - Feb 2026";
  const r = readProfile(html, { now: NOW });
  assert.equal(r.monthsSinceEpic, 10);
  assert.match(r.flags.join(" "), /ends soon: viable/);
});

test("Epic QA is flagged as weaker", function () {
  const html = pad + "Epic Systems, Verona, WI — Quality Assurance (QA), Jan 2015 - Jan 2018";
  assert.equal(readProfile(html, { now: NOW }).epicRole, "QA");
});

test("proficiency is not a certification; no resume is flagged", function () {
  const r = readProfile(pad.replace(/build and configuration/g, "work") + " Hospital Billing Proficiency 2019.", { now: NOW });
  assert.equal(r.proficiencyOnly, true);
  assert.equal(readProfile("", { now: NOW }).noResume, true);
});

test("current trainers are pushed down hard", function () {
  const r = readProfile("Credentialed Trainer, Resolute HB, Mar 2024 - Present<br>" + pad, { now: NOW });
  assert.equal(r.recentTrainerOrSupport, true);
  assert.ok(profileFactors(r).score <= -20);
});

test("go-live support as a duty in a bullet is not a trainer flag", function () {
  const html = "Epic Systems Corporation | Madison, WI<br>HB Analyst, Jan 2016 - Dec 2019<br>• Led the HB and PB teams through go-live support, stabilization and production support<br>" + pad;
  const r = readProfile(html, { now: NOW });
  assert.equal(!!r.recentTrainerOrSupport, false);
  assert.equal(r.epicEmployee, true);
});
