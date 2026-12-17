"use strict";
// Everyone Bella has ever seen, kept for good. Skimmed people keep their blurb; people she opened also keep
// the full profile and her notes (both in li_profile_cache). Nothing here is ever deleted on a timer.
//   GET /api/people?q=   search
//   GET /api/people.csv  the whole thing, for a spreadsheet

const blurbs = require("./blurb-triage");

async function ensure(db) {
  await db.query("CREATE TABLE IF NOT EXISTS li_profile_cache (li_id TEXT PRIMARY KEY, data JSONB NOT NULL, fetched_at TIMESTAMPTZ DEFAULT NOW())");
  await db.query("ALTER TABLE li_profile_cache ADD COLUMN IF NOT EXISTS facts JSONB");
  await db.query("CREATE TABLE IF NOT EXISTS bella_people (li_id TEXT PRIMARY KEY, name TEXT, headline TEXT, location TEXT, url TEXT, blurb TEXT, jobs INTEGER[] DEFAULT '{}', first_seen TIMESTAMPTZ DEFAULT NOW(), last_seen TIMESTAMPTZ DEFAULT NOW())");
  await db.query("ALTER TABLE bella_people ADD COLUMN IF NOT EXISTS decided INTEGER[] DEFAULT '{}'"); // jobs she has already judged them for
}

const url = function (p) { return p.public_profile_url || (p.public_identifier ? "https://www.linkedin.com/in/" + encodeURIComponent(p.public_identifier) : p.recruiter_profile_url || p.profile_url || ""); };
function row(p) {
  return { li_id: String(blurbs.id(p)), name: p.name || p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" "), headline: String(p.headline || p.title || ""), location: typeof p.location === "string" ? p.location : "", url: url(p), blurb: blurbs.blurbText(p) };
}

/** Save everyone a search turned up. What we already knew is kept when the new result is blank. */
async function seen(db, people, jobId) {
  const by = {};
  people.forEach(function (p) { if (blurbs.id(p)) { const r = row(p), had = by[r.li_id]; if (had) Object.keys(r).forEach(function (k) { if (!r[k]) r[k] = had[k]; }); by[r.li_id] = r; } });
  const rows = Object.keys(by).map(function (k) { return by[k]; });
  if (!rows.length) return 0;
  await ensure(db);
  await db.query("INSERT INTO bella_people (li_id, name, headline, location, url, blurb, jobs) SELECT li_id, name, headline, location, url, blurb, ARRAY[$2::int] FROM jsonb_to_recordset($1::jsonb) AS x(li_id text, name text, headline text, location text, url text, blurb text) " +
    "ON CONFLICT (li_id) DO UPDATE SET name=COALESCE(NULLIF(EXCLUDED.name,''),bella_people.name), headline=COALESCE(NULLIF(EXCLUDED.headline,''),bella_people.headline), location=COALESCE(NULLIF(EXCLUDED.location,''),bella_people.location), url=COALESCE(NULLIF(EXCLUDED.url,''),bella_people.url), blurb=COALESCE(NULLIF(EXCLUDED.blurb,''),bella_people.blurb), last_seen=NOW(), " +
    "jobs=CASE WHEN $2::int = ANY(bella_people.jobs) THEN bella_people.jobs ELSE bella_people.jobs || $2::int END", [JSON.stringify(rows).replace(/\\u0000/g, ""), jobId]);
  return rows.length;
}

const SELECT = "SELECT COALESCE(p.li_id, c.li_id) AS li_id, COALESCE(NULLIF(p.name,''), TRIM(CONCAT(c.facts->'who'->>'firstName',' ',c.facts->'who'->>'lastName'))) AS name, COALESCE(NULLIF(c.facts->'facts'->>'title',''), p.headline, c.facts->'who'->>'headline') AS title, " +
  "c.facts->'facts'->>'company' AS company, COALESCE(NULLIF(p.location,''), c.facts->'who'->>'location') AS location, c.facts->'facts'->>'mainApp' AS main_app, " +
  "CASE WHEN jsonb_typeof(c.facts->'facts'->'certifications')='array' THEN (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(c.facts->'facts'->'certifications') x) END AS certs, " +
  "c.facts->'facts'->>'summary' AS summary, COALESCE(NULLIF(p.url,''), c.facts->'who'->>'publicLinkedinUrl', c.facts->'who'->>'linkedinUrl') AS url, p.jobs, COALESCE(p.first_seen, c.fetched_at) AS first_seen, COALESCE(p.last_seen, c.fetched_at) AS last_seen, c.fetched_at AS profile_read, p.blurb " +
  "FROM bella_people p FULL OUTER JOIN li_profile_cache c ON c.li_id = p.li_id";

async function search(db, q, limit) {
  await ensure(db);
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8), vals = words.map(function (w) { return "%" + w.replace(/[\\%_]/g, "\\$&") + "%"; });
  const where = words.map(function (w, i) { return "LOWER(CONCAT_WS(' ', t.name, t.title, t.company, t.location, t.main_app, t.certs, t.summary, t.blurb)) LIKE $" + (i + 1); }).join(" AND ");
  const total = await db.getOne("SELECT COUNT(*)::int AS n FROM (" + SELECT + ") t" + (where ? " WHERE " + where : ""), vals);
  const rows = await db.getAll("SELECT * FROM (" + SELECT + ") t" + (where ? " WHERE " + where : "") + " ORDER BY (t.profile_read IS NULL), t.last_seen DESC" + (limit ? " LIMIT " + Number(limit) : ""), vals);
  return { total: total.n, rows: rows };
}

/** Who she has already judged for this job, so looking again means new people. */
async function decidedFor(db, jobId) { await ensure(db); return new Set((await db.getAll("SELECT li_id FROM bella_people WHERE $1::int = ANY(decided)", [jobId])).map(function (r) { return r.li_id; })); }
async function decide(db, ids, jobId) { if (ids.length) await db.query("UPDATE bella_people SET decided = decided || $2::int WHERE li_id = ANY($1::text[]) AND NOT ($2::int = ANY(COALESCE(decided,'{}')))", [ids.map(String), jobId]); }

/** A cell a spreadsheet shows as text: quoted, and never run as a formula. */
function cell(v) {
  let s = v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : Array.isArray(v) ? v.map(function (j) { return "#" + j; }).join(" ") : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
const COLS = [["Name", "name"], ["Title", "title"], ["Company", "company"], ["Location", "location"], ["Main Epic app", "main_app"], ["Epic certifications", "certs"], ["Summary", "summary"], ["LinkedIn", "url"], ["Seen for jobs", "jobs"], ["First seen", "first_seen"], ["Last seen", "last_seen"], ["Profile last read", "profile_read"], ["Search result text", "blurb"]];
function csv(rows) {
  return "\ufeff" + [COLS.map(function (c) { return cell(c[0]); }).join(",")].concat(rows.map(function (r) { return COLS.map(function (c) { return cell(r[c[1]]); }).join(","); })).join("\r\n");
}

function register(app, db) {
  app.get("/api/people", async function (req, res) {
    try { const r = await search(db, req.query.q, 50); res.json({ total: r.total, people: r.rows.map(function (x) { delete x.blurb; return x; }) }); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get("/api/people.csv", async function (req, res) {
    try {
      const r = await search(db, req.query.q, 0);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="bella-people-' + new Date().toISOString().slice(0, 10) + '.csv"');
      res.send(csv(r.rows));
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
}

module.exports = { decidedFor: decidedFor, decide: decide, ensure: ensure, seen: seen, search: search, csv: csv, cell: cell, register: register };
