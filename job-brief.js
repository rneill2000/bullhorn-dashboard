"use strict";
// The whole job, every time Bella does anything about it: searching, skimming, reading profiles, writing the first
// message, answering a reply, deciding whether a resume goes to the recruiter.
// Rachel, Dec 18 2026: "It's critical that Bella always reads and analyzes the job description and notes."
//
// One place builds it, so no part of her can work from less:
//   - the job's own fields (required certifications, years, remote or onsite, start, end)
//   - the internal description
//   - every note the team filed on the opportunity in Bullhorn, newest first
//   - the public posting, last, because postings get copied from other jobs
//   - what Bella took from all of it the last time she read it (must-haves, key points)

const strip = function (s) { return String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(); };
const day = function (ms) { const d = ms ? new Date(Number(ms)) : null; return d && !isNaN(d) ? d.toISOString().slice(0, 10) : ""; };
const FIELDS = "id, title, client_name, type, status, description, public_description, custom_text1, years_required, employment_type, on_site, address_city, address_state, start_date, date_end, num_openings, date_last_modified";

/** The job with its notes. notes is null when they couldn't be read: she still reads the job, and says so. */
async function load(db, jobId) {
  const j = await db.getOne("SELECT " + FIELDS + " FROM jobs WHERE id = $1", [jobId]);
  if (!j) return null;
  j.notes = await db.getAll("SELECT action, comments_text, date_added, commenting_person_name FROM notes WHERE job_order_id = $1 AND COALESCE(is_deleted,false) = false ORDER BY date_added DESC NULLS LAST LIMIT 20", [jobId])
    .catch(function (e) { console.error("[Job] notes for #" + jobId + ": " + e.message); return null; });
  return j;
}
/** When the job or its notes last changed, in ms. */
function changedAt(j) {
  return Math.max(Number(j && j.date_last_modified) || 0, ((j && j.notes) || []).reduce(function (m, n) { return Math.max(m, Number(n.date_added) || 0); }, 0));
}

/** Everything about the job as text, most trusted first. opts.client === false leaves the client's name out. */
function text(j, mustHaves, opts) {
  const inside = strip(j.description).slice(0, 5000), pub = strip(j.public_description).slice(0, 3000);
  const fields = [["Required Epic certifications", j.custom_text1], ["Minimum years", j.years_required], ["Employment type", j.employment_type], ["Onsite or remote", j.on_site],
    ["Location", opts && opts.client === false ? "" : [j.address_city, j.address_state].filter(Boolean).join(", ")], ["Start", day(j.start_date)], ["Scheduled end", day(j.date_end)], ["Openings", j.num_openings]]
    .filter(function (f) { return f[1] != null && String(f[1]).trim() && String(f[1]) !== "0"; }).map(function (f) { return f[0] + ": " + String(f[1]).trim(); }).join("\n");
  const notes = (j.notes || []).map(function (n) { return "- " + [day(n.date_added), n.action, n.commenting_person_name].filter(Boolean).join(", ") + ": " + strip(n.comments_text).slice(0, 700); }).join("\n").slice(0, 6000);
  return ["JOB #" + j.id + ": " + j.title + " for " + (opts && opts.client === false ? "a client" : j.client_name || "?"),
    mustHaves && "RACHEL'S MUST-HAVES: " + String(mustHaves).slice(0, 4000),
    fields && "JOB FIELDS:\n" + fields,
    inside && "INTERNAL NOTES:\n" + inside,
    notes && "WHAT OUR TEAM WROTE ABOUT THIS OPPORTUNITY (newest first):\n" + notes,
    j.notes === null && "(The team's notes on this job could not be read just now.)",
    pub && pub !== inside && "PUBLIC POSTING:\n" + pub].filter(Boolean).join("\n\n");
}

const KEY = function (jobId) { return "jobread:" + Number(jobId); };
/** What Bella took from the job the last time she read it, or null. */
async function saved(db, jobId) {
  const r = await db.getOne("SELECT v FROM engine_settings WHERE k = $1", [KEY(jobId)]).catch(function () { return null; });
  try { return r ? JSON.parse(r.v) : null; } catch (e) { return null; }
}
async function save(db, jobId, read) {
  await db.query("CREATE TABLE IF NOT EXISTS engine_settings (k TEXT PRIMARY KEY, v TEXT)");
  await db.query("INSERT INTO engine_settings (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [KEY(jobId), JSON.stringify(read)]);
}
/** True when the job or a note on it changed after she last read it (or she never has). */
function stale(read, j) { return !read || !read.at || Date.parse(read.at) < changedAt(j); }
function readText(read) {
  if (!read) return "";
  return [(read.mustHave || []).length && "Must-haves: " + read.mustHave.join("; "), (read.keyPoints || []).length && "Key points: " + read.keyPoints.join("; ")].filter(Boolean).join("\n");
}

/**
 * The job for a prompt that writes to a candidate (first messages, replies): fields, description, team notes, posting and
 * Bella's own read, with the client's name left off so it is never there to repeat. Null when the job isn't found.
 */
async function forMessage(db, jobId, mustHaves) {
  const j = await load(db, jobId);
  if (!j) return null;
  const mine = readText(await saved(db, jobId));
  return { job: j, text: [text(j, mustHaves, { client: false }), mine && "WHAT BELLA TOOK FROM THE JOB:\n" + mine].filter(Boolean).join("\n\n") };
}

module.exports = { load: load, text: text, changedAt: changedAt, saved: saved, save: save, stale: stale, readText: readText, forMessage: forMessage, strip: strip };
