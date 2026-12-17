"use strict";
// Who is this? What Bella knows about the person behind a reply, so Rachel can answer without opening LinkedIn.
// Comes from the job lists and the saved profiles. Two different people with the same name: say nothing.

const overlap = require("../sourcing-overlap");
const key = function (first, last) { return String(first || "").trim().split(/\s+/)[0].toLowerCase() + "|" + overlap.surname(last).split(" ").pop(); };
const fromName = function (name) { const w = String(name || "").split(",")[0].trim().split(/\s+/); return key(w[0], w.slice(1).join(" ")); };
const slug = function (u) { const m = String(u || "").toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/); return m ? m[1] : ""; };

/** rows: list entries (newest first). threads: {id, name, candidate_id, job_id}. Returns Map(thread id -> row). */
function pick(threads, rows) {
  const out = new Map();
  threads.forEach(function (t) {
    let hit = t.candidate_id ? rows.filter(function (r) { return r.candidate_id === t.candidate_id; }) : [];
    if (!hit.length) hit = rows.filter(function (r) { return key(r.first_name, r.last_name) === fromName(t.name) && !(t.candidate_id && r.candidate_id && r.candidate_id !== t.candidate_id); });
    const people = new Set(hit.map(function (r) { return slug(r.public_linkedin_url || r.linkedin_url) || (r.candidate_id ? "bh" + r.candidate_id : ""); }).filter(Boolean));
    if (!hit.length || people.size > 1) return;
    // The list they were messaged from says which job this is about.
    out.set(t.id, hit.find(function (r) { return t.job_id && r.job_id === t.job_id; }) || hit.find(function (r) { return r.msg_status === "sent"; }) || hit[0]);
  });
  return out;
}
const parse = function (v) { try { return typeof v === "string" ? JSON.parse(v) : v || {}; } catch (e) { return {}; } };

/** The job-list entry behind each conversation. Map(thread id -> row). */
async function rowsFor(db, threads) {
  const ids = threads.map(function (t) { return t.candidate_id; }).filter(Boolean), firsts = threads.map(function (t) { return fromName(t.name).split("|")[0]; });
  const rows = (await db.query("SELECT sc.id, sc.job_id, sc.candidate_id, sc.first_name, sc.last_name, sc.title, sc.company, sc.location, sc.certs, sc.li_degree, sc.ai_read, sc.public_linkedin_url, sc.linkedin_url, sc.overlap_status, sc.overlap_detail, sc.msg_status, sc.msg_sent_at, sc.msg_draft, j.title AS job_title, j.client_name, c.status AS bh_status" +
    " FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id=sc.job_id LEFT JOIN candidates c ON c.id=sc.candidate_id WHERE sc.candidate_id = ANY($1::int[]) OR LOWER(SPLIT_PART(TRIM(sc.first_name),' ',1)) = ANY($2::text[]) ORDER BY sc.created_at DESC", [ids, firsts])).rows;
  return pick(threads, rows);
}
async function forThreads(db, threads) {
  if (!threads.length) return new Map();
  const hits = await rowsFor(db, threads), need = [];
  hits.forEach(function (r) { const s = slug(r.public_linkedin_url || r.linkedin_url); if (s && !(parse(r.ai_read).history || []).length) need.push(s); });
  const saved = {};
  // Someone remembered from an earlier job may have no work history on the list; their saved profile does.
  if (need.length) (await db.query("SELECT LOWER(COALESCE(data->>'public_identifier', SUBSTRING(facts->'who'->>'publicLinkedinUrl' FROM '/in/([^/?]+)'))) AS slug, data FROM li_profile_cache WHERE LOWER(COALESCE(data->>'public_identifier', SUBSTRING(facts->'who'->>'publicLinkedinUrl' FROM '/in/([^/?]+)'))) = ANY($1::text[])", [need]).catch(function () { return { rows: [] }; })).rows.forEach(function (x) { saved[x.slug] = x.data; });
  const history = require("../sourcing-engine").workHistory, out = new Map();
  hits.forEach(function (r, id) {
    const ai = parse(r.ai_read), p = saved[slug(r.public_linkedin_url || r.linkedin_url)];
    out.set(id, { jobId: r.job_id, jobTitle: r.job_title, client: r.client_name, candidateId: r.candidate_id, bhStatus: r.bh_status || "", title: r.title || "", company: r.company || "", location: r.location || "", certs: r.certs || "", liDegree: r.li_degree,
      url: r.public_linkedin_url || "", overlap: { status: r.overlap_status || "unchecked", reasons: [r.overlap_detail].filter(Boolean) }, msgStatus: r.msg_status, msgSentAt: r.msg_sent_at,
      aiRead: { summary: ai.summary || ai.why || "", history: (ai.history || []).length ? ai.history : p ? history(Object.assign({}, p, p.specifics || {})) : [] } });
  });
  return out;
}
module.exports = { rowsFor: rowsFor, forThreads: forThreads, pick: pick };
