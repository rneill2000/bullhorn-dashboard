"use strict";
// Job in, recruiter starts: every open job Bella isn't working gets queued for her.
// - New open jobs (added in the last 3 days) are queued automatically, once.
// - GET /api/jobs/not-started lists every open job with no Bella work yet, for a one-tap Start on Today.
// - Urgent and hot jobs don't stop at one search: she keeps looking for people she hasn't seen for that job until it's
//   covered, closed or on hold in Bullhorn. Runs on the server, so nobody's computer needs to be on.
// - An Urgent job that is Accepting Candidates starts by itself however old it is, one every few minutes (Rachel, Dec 17, 2026).
//   Urgent but closed, covered or on hold does not.
// AUTO_START_JOBS=off turns the automatic part off.

// The status decides. A covered job can still be flagged open in Bullhorn.
const OPEN = "j.status IN ('Accepting Candidates','Open') AND COALESCE(j.is_deleted,false) = false";
const REAL = " AND j.title !~* '^\\s*extension' AND j.title !~* '(^|\\W)(sample|test)(\\W|$)'";
const ENOUGH_WAITING = 20; // don't pile more on a list she hasn't got through
const AGAIN = "again";

/** Daytime in Madison, when a recruiter would be searching. */
function workHours(now) { const d = new Date(now), p = { timeZone: "America/Chicago" }; const h = Number(d.toLocaleString("en-US", Object.assign({ hour: "numeric", hourCycle: "h23" }, p))); return h >= 7 && h < 18; }

module.exports = function registerAutoStart(app, deps) {
  const db = deps.db;

  async function notStarted(sinceDays) {
    return db.getAll(
      "SELECT j.id, j.title, j.client_name, j.type, j.date_added FROM jobs j " +
      "WHERE " + OPEN + (sinceDays ? " AND j.date_added > $1" : "") +
      REAL +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_requests r WHERE r.job_id = j.id)" +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_candidates s WHERE s.job_id = j.id)" +
      " ORDER BY (j.type IN (1,2)) DESC, j.date_added DESC LIMIT 30",
      sinceDays ? [Date.now() - sinceDays * 864e5] : []);
  }

  /** The oldest-waiting Urgent job that is Accepting Candidates and has had no search at all. */
  async function urgentWaiting() {
    return db.getOne("SELECT j.id, j.title FROM jobs j WHERE j.type = 1 AND j.status = 'Accepting Candidates' AND COALESCE(j.is_deleted,false) = false" + REAL +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_requests r WHERE r.job_id = j.id) AND NOT EXISTS (SELECT 1 FROM sourcing_candidates s WHERE s.job_id = j.id)" +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_requests q WHERE q.status IN ('queued','running') AND q.job_id > 0) ORDER BY j.date_added LIMIT 1");
  }

  app.get("/api/jobs/not-started", async function (req, res) {
    try { res.json({ jobs: await notStarted(0) }); } catch (e) { res.status(500).json({ error: e.message }); }
  });

  /** The one job most due for another look. Urgent: twice a day. Hot: once. */
  async function dueAgain() {
    return db.getOne("SELECT j.id, j.title FROM jobs j JOIN LATERAL (SELECT MAX(finished_at) AS last, BOOL_OR(status IN ('queued','running')) AS busy FROM sourcing_requests r WHERE r.job_id=j.id) r ON true" +
      " WHERE " + OPEN + REAL + " AND j.type IN (1,2) AND r.last IS NOT NULL AND NOT r.busy AND r.last < NOW() - (CASE WHEN j.type=1 THEN INTERVAL '5 hours' ELSE INTERVAL '20 hours' END)" +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_requests q WHERE q.status IN ('queued','running') AND q.job_id > 0)" +
      " AND (SELECT COUNT(*) FROM sourcing_candidates s WHERE s.job_id=j.id AND COALESCE(s.review_status,'pending')='pending' AND COALESCE(s.overlap_status,'') NOT IN ('on_job','client')) < " + ENOUGH_WAITING +
      " ORDER BY j.type, r.last LIMIT 1");
  }
  async function again(now) {
    if (String(process.env.AUTO_START_JOBS || "on").toLowerCase() === "off" || !db.ready || !workHours(now || Date.now())) return null;
    const j = await dueAgain(); if (!j) return null;
    await db.createSourcingRequest(j.id, "", { id: AGAIN, name: "Keeps looking" });
    console.log("[AutoStart] looking again for job " + j.id + " " + j.title);
    return j.id;
  }

  async function tick() {
    if (String(process.env.AUTO_START_JOBS || "on").toLowerCase() === "off" || !db.ready) return;
    try {
      for (const j of await notStarted(3)) {
        await db.createSourcingRequest(j.id, "", { id: "auto", name: "Auto-start (new job)" });
        console.log("[AutoStart] queued Bella for job " + j.id + " " + j.title);
      }
      const u = await urgentWaiting();
      if (u) { await db.createSourcingRequest(u.id, "", { id: "auto", name: "Auto-start (urgent job)" }); console.log("[AutoStart] queued Bella for urgent job " + u.id + " " + u.title); return u.id; }
    } catch (e) { console.error("[AutoStart] " + e.message); }
    return null;
  }
  if (!deps.noTimer) {
    setTimeout(tick, 90 * 1000).unref();
    setInterval(tick, 5 * 60 * 1000).unref(); // a new job is picked up within minutes
    setInterval(function () { again().catch(function (e) { console.error("[AutoStart] again: " + e.message); }); }, 10 * 60 * 1000).unref();
  }
  return { again: again, notStarted: notStarted, tick: tick };
};
module.exports.AGAIN = AGAIN;
module.exports.OPEN = OPEN;
module.exports.workHours = workHours;
