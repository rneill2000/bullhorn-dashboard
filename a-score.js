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
  if (appCert) { s += 25; why.push((f.certifications || []).find(function (c) { return fitsJob(c, job); }) + " certified"); }
  else if (job.app && fitsJob(f.mainApp, job)) { s += 12; why.push(f.mainApp + " main app"); }
  const consults = /consultant|independent|firm/.test(f.currentType || "") || (f.competitorFirms || []).length > 0 || f.roleType === "consultant";
  if (consults) { s += 15; why.push("consults"); }
  else if (f.epicAlumni && monthsSince(f.epicLeftDate) != null && monthsSince(f.epicLeftDate) <= 18) { s += 15; why.push("fresh out of Epic"); }
  const age = monthsSince(f.lastHandsOnBuild);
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

  if (pm === "some") s = Math.min(s, 69); // never "looks like an A" for a PM role without PM work on record
  s = Math.max(0, Math.min(100, s));
  return { score: s, band: s >= 70 ? "A" : s >= 45 ? "B" : "C", why: why.join(", ") };
}

module.exports = { score: score, sameApp: sameApp, fitsJob: fitsJob, pmEvidence: pmEvidence, monthsSince: monthsSince };
