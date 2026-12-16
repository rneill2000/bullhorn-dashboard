"use strict";
// Job in, recruiter starts: every open job Bella isn't working gets queued for her.
// - New open jobs (added in the last 3 days) are queued automatically, once.
// - GET /api/jobs/not-started lists every open job with no Bella work yet, for a one-tap Start on Today.
// AUTO_START_JOBS=off turns the automatic part off.

const OPEN = "(j.status IN ('Accepting Candidates','Open') OR j.is_open = true) AND COALESCE(j.is_deleted,false) = false";

module.exports = function registerAutoStart(app, deps) {
  const db = deps.db;

  async function notStarted(sinceDays) {
    return db.getAll(
      "SELECT j.id, j.title, j.client_name, j.type, j.date_added FROM jobs j " +
      "WHERE " + OPEN + (sinceDays ? " AND j.date_added > $1" : "") +
      " AND j.title !~* '^\\s*extension' AND j.title !~* '(^|\\W)(sample|test)(\\W|$)'" +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_requests r WHERE r.job_id = j.id)" +
      " AND NOT EXISTS (SELECT 1 FROM sourcing_candidates s WHERE s.job_id = j.id)" +
      " ORDER BY (j.type IN (1,2)) DESC, j.date_added DESC LIMIT 30",
      sinceDays ? [Date.now() - sinceDays * 864e5] : []);
  }

  app.get("/api/jobs/not-started", async function (req, res) {
    try { res.json({ jobs: await notStarted(0) }); } catch (e) { res.status(500).json({ error: e.message }); }
  });

  async function tick() {
    if (String(process.env.AUTO_START_JOBS || "on").toLowerCase() === "off" || !db.ready) return;
    try {
      for (const j of await notStarted(3)) {
        await db.createSourcingRequest(j.id, "", { id: "auto", name: "Auto-start (new job)" });
        console.log("[AutoStart] queued Bella for job " + j.id + " " + j.title);
      }
    } catch (e) { console.error("[AutoStart] " + e.message); }
  }
  setTimeout(tick, 90 * 1000);
  setInterval(tick, 15 * 60 * 1000).unref();
};
