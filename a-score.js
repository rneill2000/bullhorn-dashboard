"use strict";
// What an Anura A looks like, from Rachel's own grades (grade study, Dec 16 2026: 525 A's vs 437 B's).
//   Worked at Epic: A 80% vs B 13%  (implementation / technical services, rarely QA)
//   Trainer history: A 10% vs B 19%;  2+ stints under 6 months: A 13% vs B 22%
//   More years did NOT make an A (median Epic years A 7.7 vs B 10.5); competitor history didn't separate.
// Plus Rachel's rules: Epic certified only, never credentialed/trainer, consulted before or fresh out of Epic.
//
// Input: the same fact shape the grade study and profile reads produce.
// Output: { score 0-100, band "A"|"B"|"C", why: one line, out: reason if excluded }.

const MONTH = 30.44 * 864e5;

function monthsSince(ym) {
  if (!ym) return null;
  const s = String(ym);
  if (/current|present/i.test(s)) return 0;
  const m = s.match(/(\d{4})(?:-(\d{1,2}))?/);
  if (!m) return null;
  const d = new Date(Number(m[1]), m[2] ? Number(m[2]) - 1 : 6, 1);
  return Math.max(0, (Date.now() - d.getTime()) / MONTH);
}

function sameApp(a, b) {
  if (!a || !b) return false;
  const n = function (s) { return String(s).toLowerCase().replace(/epic|resolute|application|analyst|\s+/g, " ").replace(/hospital billing/, "hb").replace(/professional billing/, "pb").trim(); };
  const x = n(a), y = n(b);
  return !!x && !!y && (x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0);
}

/** Every app that fits the job: the main one, plus the others its notes accept (a rev cycle PM can come from HB, PB, Access or HIM). */
function jobApps(job) {
  return [job && job.app].concat((job && Array.isArray(job.apps) && job.apps) || []).filter(Boolean);
}
function fitsJob(app, job) { return jobApps(job).some(function (a) { return sameApp(app, a); }); }

/**
 * Have they built in the job's app, or do they only hold its certification? (Epic's own staff are often certified in apps they never worked in.)
 * "main" = it is the app they are deepest in; "some" = build there on record; "alt" = their main app is another one the job accepts; "none".
 */
function handsOn(f, job) {
  const app = job && job.app;
  if (!app) return null;
  f = f || {};
  if (sameApp(f.mainApp, app)) return "main";
  const by = f.buildYears || {};
  if (Object.keys(by).some(function (k) { return sameApp(k, app) && Number(by[k]) > 0; })) return "some";
  // A LinkedIn read says when they last built in the app it was read for. Read for another job's app, it says nothing here.
  if (!f.buildYears && f.lastHandsOnBuild && (!f.forApp || sameApp(f.forApp, app))) return "some";
  return fitsJob(f.mainApp, job) ? "alt" : "none";
}

// The firms with the best consultants (firms.js). Anyone working there is worth getting in front of.
const firms = require("./firms");
const FIRM_NAMES = firms.NAMES;
/** {tier: 1|2, name, now: bool} for the best firm on their record, or null. */
function firm(f) {
  f = f || {};
  const now = [f.company, f.currentEmployer].concat((f.currentRoles || []).map(function (r) { return r && r.company; })).filter(Boolean).map(String);
  const all = now.concat((f.competitorFirms || []).map(String));
  const best = function (list) { return list.map(function (x) { return { hit: firms.firmOf(x), text: x }; }).filter(function (x) { return x.hit; }).sort(function (a, b) { return a.hit.tier - b.hit.tier; })[0]; };
  const cur = best(now), any = best(all);
  if (!any) return null;
  const use = cur && cur.hit.tier <= any.hit.tier ? cur : any;
  return { tier: use.hit.tier, name: use.text.slice(0, 40), now: use === cur };
}

const isPmJob = function (job) { return /\bpm\b|program|project/i.test((job && job.role) || ""); };
const PM_TITLE = /\b(project|program|portfolio|implementation)\s+(project\s+)?(manager|director|lead)\b|\bPMO\b|\bPM\b(?!\s*&)/i;
/** "yes" = has run projects as the job; "some" = led teams, or ran Epic installs (Epic's implementation staff are project managers); "no". */
function pmEvidence(f) {
  const titles = [f.title].concat((f.currentRoles || []).map(function (r) { return r && r.title; })).filter(Boolean).join(" | ");
  if (/^(pm|program_manager)$/.test(f.roleType || "") || PM_TITLE.test(titles) || (f.certifications || []).some(function (c) { return /\bPMP\b|project management professional/i.test(c); })) return "yes";
  if (/lead|director/.test(f.roleType || "") || f.leadOrArchitect || (f.epicAlumni && f.epicRole === "implementation")) return "some";
  return "no";
}

function score(f, job) {
  f = f || {};
  job = job || {};
  if (f.credentialed) return { score: 0, band: "C", out: "credentialed", why: "Credentialed (trainer credential)" };
  if (/trainer|ate_go_live|support/.test(f.roleType || "")) return { score: 0, band: "C", out: "trainer/support", why: "Trainer or go-live support" };
  const certs = (f.certifications || []).join(" ");
  const certified = (f.certifications || []).length > 0 || /certif/i.test(certs);
  if (f.certifications && !certified) return { score: 0, band: "C", out: "not Epic certified", why: "No Epic certification" };

  const pmJob = isPmJob(job), pm = pmJob ? pmEvidence(f) : null;
  if (pm === "no") return { score: 0, band: "C", out: "not a project manager", why: "No project management on record" };

  let s = 0;
  const why = [];
  if (pm === "yes") { s += 30; why.push("project manager"); }
  else if (pm === "some") why.push(f.epicRole === "implementation" && f.epicAlumni ? "ran installs at Epic, confirm PM work since" : "has led teams, confirm PM work");
  if (f.epicAlumni) {
    if (/implementation|technical_services|application/.test(f.epicRole || "")) { s += 40; why.push("ex-Epic " + String(f.epicRole).replace("_", " ")); }
    else { s += 15; why.push("ex-Epic" + (f.epicRole ? " (" + f.epicRole + ")" : "")); }
  }
  const appCert = job.app && (f.certifications || []).some(function (c) { return fitsJob(c, job); });
  // An analyst is hired to build. The certification alone never makes an A: ask what they built.
  const built = pmJob ? null : handsOn(f, job);
  let ask = null;
  if (appCert && built === "none") {
    s += 10; why.push((f.certifications || []).find(function (c) { return fitsJob(c, job); }) + " certified, but no " + job.app + " build on record, so ask");
    ask = "How much hands-on " + job.app + " build have you done, and where?";
  }
  else if (appCert) { s += 25; why.push((f.certifications || []).find(function (c) { return fitsJob(c, job); }) + " certified"); }
  else if (job.app && fitsJob(f.mainApp, job)) { s += 12; why.push(f.mainApp + " main app"); }
  if (built === "main") { s += 15; why.push(job.app + " is their main app"); }
  else if (built === "some") { s += 8; why.push("has built in " + job.app); }
  else if (built === "alt" && appCert) { why.push("main app is " + f.mainApp); ask = "How much of your work has been " + job.app + " build?"; }
  const consults = /consultant|independent|firm/.test(f.currentType || "") || (f.competitorFirms || []).length > 0 || f.roleType === "consultant";
  if (consults) { s += 15; why.push("consults"); }
  else if (f.epicAlumni && monthsSince(f.epicLeftDate) != null && monthsSince(f.epicLeftDate) <= 18) { s += 15; why.push("fresh out of Epic"); }
  // Open to work on LinkedIn is never a requirement: nobody is left out for not showing it. It counts most for someone
  // employed by a health system, where it means they're ready to leave; for a consultant it is a hint, since many leave
  // it on between engagements. (Rachel, Dec 18 2026)
  if (f.openToWork) {
    if (f.currentType === "health_system_fte") { s += 10; why.push("open to work while employed by a health system"); }
    else { s += 3; why.push("open to work"); }
  }
  const fm = firm(f);
  if (fm) { s += fm.tier === 1 ? 12 : 6; why.push((fm.now ? "at " : "was at ") + fm.name + (fm.tier === 1 ? ", one of the best firms" : "")); }
  const age = f.forApp && job.app && !sameApp(f.forApp, job.app) ? null : monthsSince(f.lastHandsOnBuild);
  if (age != null && age <= 24) { s += 15; why.push("hands-on " + (age < 2 ? "now" : Math.round(age) + " mo ago")); }
  else if (age != null && pm !== "yes") { s -= 15; why.push("last hands-on " + Math.round(age / 12) + "+ yrs ago"); }
  const st = f.stints || {};
  if (st.under6mo > 1) { s -= 15; why.push("short stints"); }
  else if (st.avgMonths >= 12) s += 5;
  if (f.trainerHistory) { s -= 10; why.push("trainer history"); }
  if (f.grade === "A") { s += 10; why.push("graded A"); } else if (f.grade === "B") s += 4;
  // PM roles: led implementations count more than build depth.
  if (pmJob) {
    if (typeof f.goLives === "number" && f.goLives >= 3) { s += 5; why.push(f.goLives + " go-lives"); }
  }

  if (ask && built === "none") s = Math.min(s, 69); // certified without build on record: a maybe until they say what they built
  if (pm === "some") s = Math.min(s, 69); // never "looks like an A" for a PM role without PM work on record
  s = Math.max(0, Math.min(100, s));
  return { score: s, band: s >= 70 ? "A" : s >= 45 ? "B" : "C", why: why.join(", "), ask: ask };
}

module.exports = { score: score, firm: firm, FIRM_NAMES: FIRM_NAMES, handsOn: handsOn, sameApp: sameApp, fitsJob: fitsJob, pmEvidence: pmEvidence, monthsSince: monthsSince };
