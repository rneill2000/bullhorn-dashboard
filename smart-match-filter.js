"use strict";
// Hard filters applied after Smart Match scores candidates for one job.
// Scores rank people; these rules remove people who can't take this job at all,
// so a recruiter never reaches out to someone already on the job or busy past the start.

const DAY_MS = 86400000;
const DEFAULT_GRACE_DAYS = 14;
const STALE_DAYS = 90;   // a "free since" date older than this is probably out of date
const NEVER_CONTACT_STATUSES = ["dnu", "do not use", "do not contact"];

// Anura never staffs trainers or go-live surge. Judged on the current title and
// preferred role, so a PM who started out as a CT years ago is not dropped.
const TRAINER_OR_GO_LIVE = new RegExp([
  "\\btrain(er|ers|ing)\\b",            // credentialed/principal/application trainer, training manager/lead
  "credential", "\\binstructor\\b", "\\beducator\\b",
  "go[- ]?live (support|surge|specialist|consultant|resource)",
  "at[- ]the[- ]elbow", "command[- ]center", "super[- ]?user",
  "\\bcutover support\\b", "\\bactivation support\\b",
].join("|"), "i");
// Trainer abbreviations only in capitals, so "at", "ct" and "pt" inside ordinary words never trip it.
const TRAINER_ABBREV = /\b(CTs?|PTs?|ATs?|ATE)\b/;

// What Anura does staff: analysts (build), project/program managers, implementation
// and application leadership. Anything else in the title is not a fit.
const ALLOWED_ROLE = new RegExp([
  "analyst", "\\bbuild", "architect", "\\bconsultant\\b", "\\bspecialist\\b",
  "project", "program", "\\bPg?Ms?\\b", "\\bPMO\\b", "\\bPMP\\b", "implementation",
  "\\b(application|applications|apps|IS|IT|EHR|EMR|Epic|clinical|ancillary|systems?|informatics|integration)\\b[^|]{0,40}\\b(manager|director|lead|executive)\\b",
  "\\b(manager|director|lead|executive)\\b[^|]{0,40}\\b(application|applications|apps|IS|IT|EHR|EMR|Epic|clinical systems|ancillary|informatics|integration)\\b",
  "\\bCIO\\b", "\\bCMIO\\b", "\\bVP\\b", "vice president",
].join("|"), "i");

// What kind of person the job wants, read from its title.
const PM_JOB = /\b(project|program|implementation)\s+(manager|lead|director)|\bPg?M\b|\bPMO\b|\bdirector\b|\bmanager\b/i;
const ANALYST_JOB = /\banalyst|\bbuild|\bbuilder|\bconsultant\b/i;
function jobRoleType(jobTitle) {
  const t = String(jobTitle || "");
  if (PM_JOB.test(t)) return "pm";
  if (ANALYST_JOB.test(t)) return "analyst";
  return "any";
}

// Someone whose title says PM, program, project, implementation lead or leadership.
const PM_PERSON = new RegExp([
  "project", "program", "\\bPg?Ms?\\b", "\\bPMO\\b", "\\bPMP\\b", "implementation (manager|lead|director|executive)",
  "\\b(director|manager|executive|vp|vice president|cio|cmio)\\b",
].join("|"), "i");

// Someone whose title says hands-on analyst work.
const ANALYST_PERSON = /analyst|\bbuild|builder|\bconsultant\b|specialist|architect|engineer\b.*epic|epic.*engineer/i;

function roleFit(c) {
  const text = [c.title, c.preferredRole].filter(Boolean).join(" | ");
  if (!text.trim()) return "unknown";
  if (ALLOWED_ROLE.test(text)) return "fit";
  // A bare "Director" or "Manager" says nothing either way: keep and confirm.
  if (/^\s*(senior |sr\.? |interim )?(manager|director|lead|consultant|executive)\s*$/i.test(text)) return "unknown";
  return "no";
}

function trainerOrGoLive(c) {
  const text = [c.title, c.preferredRole].filter(Boolean).join(" | ");
  const m = text.match(TRAINER_OR_GO_LIVE) || text.match(TRAINER_ABBREV);
  return m ? m[0] : null;
}

function fmtDate(ms) {
  const d = new Date(ms);
  return (d.getUTCMonth() + 1) + "/" + d.getUTCDate() + "/" + d.getUTCFullYear();
}

// A real availability date, not Bullhorn's 0 / 1970 placeholder.
function realDate(v) {
  const n = Number(v);
  return n > 946684800000 ? n : null;
}

/**
 * @param {Array} candidates scored rows; each needs id, status, availMs (ms or null)
 * @param {Object} opts
 *   startMs     job start date in ms (null = no start date on the job)
 *   onJob       Map of candidateId -> submission status for this job
 *   graceDays   how far past the start someone may free up and still count
 * @returns {{kept: Array, excluded: Array, counts: Object}}
 */
function applyJobFilters(candidates, opts) {
  const o = opts || {};
  const startMs = realDate(o.startMs);
  const onJob = o.onJob || new Map();
  const grace = (o.graceDays == null ? DEFAULT_GRACE_DAYS : o.graceDays) * DAY_MS;
  const kept = [];
  const excluded = [];
  const counts = { onJob: 0, availableTooLate: 0, doNotContact: 0, trainerOrGoLive: 0, notAnalystOrPm: 0, analystForPmRole: 0, pmForAnalystRole: 0, staleAvailability: 0, unknownAvailability: 0 };
  const wants = jobRoleType(o.jobTitle);

  (candidates || []).forEach(function (c) {
    const status = String(c.status || "").toLowerCase().trim();
    if (NEVER_CONTACT_STATUSES.indexOf(status) >= 0) {
      counts.doNotContact++;
      excluded.push(Object.assign({}, c, { excludedReason: "Status " + c.status }));
      return;
    }
    const tr = trainerOrGoLive(c);
    if (tr) {
      counts.trainerOrGoLive++;
      excluded.push(Object.assign({}, c, { excludedReason: "Trainer / go-live support (\"" + tr + "\" in title)" }));
      return;
    }
    const fit = roleFit(c);
    if (fit === "no") {
      counts.notAnalystOrPm++;
      excluded.push(Object.assign({}, c, { excludedReason: "Not an analyst or PM role (" + (c.title || c.preferredRole) + ")" }));
      return;
    }
    if (wants === "pm" && fit === "fit") {
      const text = [c.title, c.preferredRole].filter(Boolean).join(" | ");
      if (!PM_PERSON.test(text)) {
        counts.analystForPmRole++;
        excluded.push(Object.assign({}, c, { excludedReason: "Analyst, not a PM (" + (c.title || c.preferredRole) + ")" }));
        return;
      }
    }
    if (wants === "analyst" && fit === "fit") {
      const t2 = [c.title, c.preferredRole].filter(Boolean).join(" | ");
      if (!ANALYST_PERSON.test(t2)) {
        counts.pmForAnalystRole++;
        excluded.push(Object.assign({}, c, { excludedReason: "Not an analyst (" + (c.title || c.preferredRole) + ")" }));
        return;
      }
    }
    if (onJob.has(c.id)) {
      counts.onJob++;
      excluded.push(Object.assign({}, c, { excludedReason: "Already on this job (" + onJob.get(c.id) + ")" }));
      return;
    }
    const avail = realDate(c.availMs);
    if (startMs && avail && avail > startMs + grace) {
      counts.availableTooLate++;
      excluded.push(Object.assign({}, c, {
        excludedReason: "Available " + fmtDate(avail) + ", after the " + fmtDate(startMs) + " start",
      }));
      return;
    }
    const row = Object.assign({}, c);
    const nowMs = o.nowMs || Date.now();
    if (avail && avail < nowMs - STALE_DAYS * DAY_MS) {
      counts.staleAvailability++;
      row.availabilityStale = true;
      row.matchFactors = (row.matchFactors || []).concat(["⚠️ Availability date " + fmtDate(avail) + " is old — they may have been placed since; confirm"]);
    }
    if (fit === "unknown") {
      row.matchFactors = (row.matchFactors || []).concat(["❓ Title too vague in Bullhorn — confirm analyst/PM role"]);
    }
    if (!avail) {
      counts.unknownAvailability++;
      row.availabilityUnknown = true;
      row.matchFactors = (row.matchFactors || []).concat(["❓ No availability date in Bullhorn — confirm before submitting"]);
    }
    kept.push(row);
  });

  return { kept: kept, excluded: excluded, counts: counts };
}

module.exports = { applyJobFilters, realDate, trainerOrGoLive, roleFit, jobRoleType, DEFAULT_GRACE_DAYS };
