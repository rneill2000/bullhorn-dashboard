"use strict";
// Hard filters applied after Smart Match scores candidates for one job.
// Scores rank people; these rules remove people who can't take this job at all,
// so a recruiter never reaches out to someone already on the job or busy past the start.

const DAY_MS = 86400000;
const DEFAULT_GRACE_DAYS = 14;
const NEVER_CONTACT_STATUSES = ["dnu", "do not use", "do not contact"];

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
  const counts = { onJob: 0, availableTooLate: 0, doNotContact: 0, unknownAvailability: 0 };

  (candidates || []).forEach(function (c) {
    const status = String(c.status || "").toLowerCase().trim();
    if (NEVER_CONTACT_STATUSES.indexOf(status) >= 0) {
      counts.doNotContact++;
      excluded.push(Object.assign({}, c, { excludedReason: "Status " + c.status }));
      return;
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
    if (!avail) {
      counts.unknownAvailability++;
      row.availabilityUnknown = true;
      row.matchFactors = (c.matchFactors || []).concat(["❓ No availability date in Bullhorn — confirm before submitting"]);
    }
    kept.push(row);
  });

  return { kept: kept, excluded: excluded, counts: counts };
}

module.exports = { applyJobFilters, realDate, DEFAULT_GRACE_DAYS };
