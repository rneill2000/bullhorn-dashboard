// Overlap check for the Sourcing Board.
//
// Rachel recruits from her Carex Recruiter seat; the team works in the Anura
// contract, and neither can see the other's projects or InMails. Before she
// reviews a pipeline, every person gets one label so she never messages
// someone a teammate already has in play:
//
//   on_job        someone is already working them for THIS job  -> skip
//   team_touched  contacted for another role (who, when, result)
//   clear         checked, nobody has touched them
//   unchecked     not checked yet
//
// Two sources feed it:
//   1. Recorded LinkedIn checks (overlap_status/overlap_detail), written when
//      Claude sweeps both Recruiter contracts for a pipeline.
//   2. What the dashboard already knows: Bullhorn submissions on this job, and
//      outreach logged on other jobs' sourcing boards.
// The strongest label wins: on_job > team_touched > clear > unchecked.

var RANK = { unchecked: 0, clear: 1, team_touched: 2, on_job: 3 };
var LABELS = {
  on_job: "On this job",
  team_touched: "Team touched",
  clear: "Clear",
  unchecked: "Not checked",
};
var REVIEW = ["pending", "approved", "skipped"];

function stronger(a, b) {
  return (RANK[b] || 0) > (RANK[a] || 0) ? b : a;
}

function isoDay(v) {
  var d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? String(v).slice(0, 10) : d.toISOString().slice(0, 10);
}

function normLinkedIn(url) {
  if (!url) return "";
  return String(url).toLowerCase().split("?")[0].replace(/\/+$/, "");
}

// row:  a sourcing row ({candidateId, linkedinUrl, overlapStatus, overlapDetail, overlapCheckedAt})
// ctx:  {submissions: [{candidateId, status, sendingUser}] for this job,
//        otherOutreach: [{candidateId, linkedinUrl, jobId, jobTitle, stage, by, at}]}
function overlapFor(row, ctx) {
  ctx = ctx || {};
  var status = RANK[row.overlapStatus] !== undefined ? row.overlapStatus : "unchecked";
  var reasons = [];
  if (row.overlapDetail) reasons.push(row.overlapDetail);

  if (row.candidateId) {
    (ctx.submissions || []).forEach(function (s) {
      if (s.candidateId === row.candidateId) {
        status = stronger(status, "on_job");
        reasons.push("Bullhorn: on this job (" + (s.status || "submitted") + (s.sendingUser ? ", " + s.sendingUser : "") + ")");
      }
    });
  }

  var li = normLinkedIn(row.linkedinUrl);
  (ctx.otherOutreach || []).forEach(function (o) {
    var same = (row.candidateId && o.candidateId === row.candidateId) || (li && normLinkedIn(o.linkedinUrl) === li);
    if (!same) return;
    status = stronger(status, "team_touched");
    reasons.push("Dashboard: " + (o.stage || "contacted") + " for " + (o.jobTitle || "job " + o.jobId) +
      (o.by ? " by " + o.by : "") + (o.at ? " (" + isoDay(o.at) + ")" : ""));
  });

  // Dedupe reasons, keep order.
  var seen = {};
  reasons = reasons.filter(function (r) { if (seen[r]) return false; seen[r] = 1; return true; });

  return { status: status, label: LABELS[status], reasons: reasons, checkedAt: row.overlapCheckedAt || null };
}

// What Rachel should message: she approved it and nobody is on this job.
function readyToMessage(row, overlap) {
  return row.reviewStatus === "approved" && overlap.status !== "on_job";
}

module.exports = { overlapFor: overlapFor, readyToMessage: readyToMessage, normLinkedIn: normLinkedIn, LABELS: LABELS, REVIEW: REVIEW, RANK: RANK };
