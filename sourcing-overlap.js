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

var clientMatch = require("./client-match");

var RANK = { unchecked: 0, clear: 1, team_touched: 2, on_job: 3, client: 4 };
var LABELS = {
  client: "Works at a current client",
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

  // What the team did with them in Bullhorn lately, newest first: other jobs' submissions and outreach notes.
  (row.candidateId ? ctx.teamTouches || [] : []).filter(function (t) { return t.candidateId === row.candidateId; })
    .sort(function (a, b) { return (b.at || 0) - (a.at || 0); }).slice(0, 3).forEach(function (t) {
      status = stronger(status, "team_touched");
      reasons.push("Bullhorn: " + t.what + (t.jobTitle ? " for " + t.jobTitle : "") + (t.by ? ", " + t.by : "") + (t.at ? " (" + isoDay(t.at) + ")" : ""));
    });

  // Never poach from a current client. A clear name match is a hard stop;
  // a related name (parent system vs one hospital) is shown for Rachel to judge.
  var roles = row.currentRoles && row.currentRoles.length ? row.currentRoles : [{ title: row.title, company: row.company }];
  var conflict = clientMatch.clientConflict(roles, ctx.clients || []);
  var clientFlag = null;
  if (conflict) {
    clientFlag = conflict;
    if (conflict.how === "contract") {
      // LinkedIn itself says contract, freelance or self-employed for that job: a consultant there is fine.
      clientFlag = null;
      reasons.unshift("On contract at " + conflict.employer + ", a current client (" + conflict.client + "). A consultant there is fine to recruit.");
    } else if (conflict.how === "unclear" && row.clientOk) {
      clientFlag = null;
      reasons.unshift("At " + conflict.employer + ", a current client (" + conflict.client + "); Rachel confirmed they're a consultant there, not an employee.");
    } else if (conflict.how === "unclear") {
      // The title says consultant, or Bella read them as one, but nothing says this job is a contract. Rachel decides.
      clientFlag = { strength: "maybe" };
      reasons.unshift("At " + conflict.employer + ", a current client (" + conflict.client + "). Looks like a consultant there, but it doesn't say contract. Fine if they're a consultant; confirm they aren't the client's employee before approving.");
    } else if (conflict.strength === "match") {
      status = "client";
      reasons.unshift((conflict.how === "contract" ? "On contract at " : "Works at ") + conflict.employer + ", a current client (" + conflict.client + "). Don't recruit.");
    } else if (row.clientOk) {
      clientFlag = null;
      reasons.unshift("Works at " + conflict.employer + "; Rachel confirmed this is not client " + conflict.client + ".");
    } else {
      reasons.unshift("Works at " + conflict.employer + ". Could be part of current client " + conflict.client + "; confirm before approving.");
    }
  }

  // Dedupe reasons, keep order.
  var seen = {};
  reasons = reasons.filter(function (r) { if (seen[r]) return false; seen[r] = 1; return true; });

  // Team reached out and never heard back: worth another try, and from
  // Rachel's personal LinkedIn when they're a 1st-degree connection.
  var retouch = status === "team_touched" && reasons.some(function (r) { return /no (reply|response)|no response yet|never (replied|responded)/i.test(r); }) &&
    !reasons.some(function (r) { return /declined|replied|accepted/i.test(r.replace(/no reply|never replied|no response( yet)?/ig, "")); });
  return { status: status, label: LABELS[status], reasons: reasons, checkedAt: row.overlapCheckedAt || null,
    clientFlag: clientFlag ? clientFlag.strength : null,
    retouch: retouch ? { channel: row.liDegree === 1 ? "personal" : "recruiter" } : null };
}

// Hard stops: already on this job, or works at a current client.
/** Bullhorn statuses that mean never contact this person, for any job. */
function neverContact(status) { return /(^|[^a-z])(dnu|do not use|do not contact)([^a-z]|$)/i.test(String(status || "")); }
function blocked(overlap) { return overlap.status === "on_job" || overlap.status === "client"; }

// What Rachel should message: she approved it and nobody is on this job.
function readyToMessage(row, overlap) {
  return row.reviewStatus === "approved" && !blocked(overlap) && overlap.clientFlag !== "maybe";
}

/** LinkedIn names carry credentials: "Stellmacher PMP", "Garvin, MA, MBA". Returns the surname alone, lower case. */
function surname(s) {
  var w = String(s || "").split(/[,(|]/)[0].trim().split(/\s+/);
  while (w.length > 1 && (/^[A-Z][A-Z.\-]{1,7}$/.test(w[w.length - 1]) && !/^[A-Z.\-]+$/.test(w[0]) || /^(jr|sr|ii|iii|iv|phd|mba|pmp|rn|bsn|msn|ms|ma|mha|mph|cpa|chfp|fhfma|cphims|md|do|csm|lssbb|lssgb)\.?$/i.test(w[w.length - 1]))) w.pop();
  return w.join(" ").toLowerCase();
}

/** Which Bullhorn record is this LinkedIn person? Same name plus the same profile link or employer; a name alone is only a maybe. */
function bullhornMatch(p, cands) {
  var key = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var slug = function (u) { var m = String(u || "").match(/linkedin\.com\/in\/([^/?#]+)/i); return m ? m[1].toLowerCase() : ""; };
  var same = (cands || []).filter(function (c) { return key(c.firstName) && key(c.firstName) === key(String(p.firstName || "").trim().split(/\s+/)[0]) && key(surname(c.lastName)) === key(surname(p.lastName)); });
  var mine = slug(p.publicLinkedinUrl), jobs = (p.currentRoles || []).map(function (r) { return key(r && r.company); }).concat(key(p.company)).filter(function (k) { return k.length > 3; });
  var sure = same.filter(function (c) { return mine && (c.links || []).some(function (l) { return String(l).toLowerCase() === mine; }); });
  if (!sure.length) sure = same.filter(function (c) { return jobs.indexOf(key(c.company)) >= 0; });
  // Same name and already being worked for this very job: that's them, whatever employer is on file.
  if (!sure.length) sure = same.filter(function (c) { return c.onJob; });
  return sure.length === 1 ? { id: sure[0].id } : { maybe: same.length > 0 };
}

module.exports = { neverContact: neverContact, bullhornMatch: bullhornMatch, surname: surname, stronger: stronger, overlapFor: overlapFor, readyToMessage: readyToMessage, blocked: blocked, normLinkedIn: normLinkedIn, LABELS: LABELS, REVIEW: REVIEW, RANK: RANK };
