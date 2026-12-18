"use strict";
// The firm watch: everyone on LinkedIn who works at the firms with the best Epic consultants (firms.js), kept for good.
// Rachel: "We always want to track and get in front of anyone working there." "We need to find consultants at our competitors."
// One firm is swept a day at most every 24 hours, a few search calls each, so it never crowds out a job search.
//   GET  /api/firm-watch            each firm: how many people, how many new this week, when it was last looked at
//   GET  /api/firm-watch/:key       the people, newest first, with whether they're in Bullhorn and whether we've messaged them
//   POST /api/firm-watch/:key/sweep look now
//   POST /api/firm-watch/on         {on}

const firms = require("./firms");
const blurbs = require("./blurb-triage");
const dnc = require("./do-not-contact");

const DAY = 864e5, PAGES = 10, NEW_DAYS = 7;
// LinkedIn shows at most about 1,000 people for one search, and a big firm has more than one search can reach
// (Evergreen has about 500 consultants, Rachel, Dec 18 2026). So each look asks a different way, in turn, and the
// list is everyone any of them found.
const ANGLES = [" AND Epic", "", " AND (analyst OR consultant)", " AND (manager OR director OR lead OR architect OR principal)", " AND (certified OR certification)", " NOT Epic"];
/** The search for a firm's n-th look. */
function queryFor(firm, n) { return firm.search + ANGLES[(Number(n) || 0) % ANGLES.length]; }
/**
 * Did the open-to-work filter really filter? The first live look marked a firm's president and its accountants as open
 * to work (Dec 18 2026): the filter had been ignored and the plain first page came back. So its results count only when
 * LinkedIn reports a total for both searches and the filtered total is clearly smaller. Otherwise only a person's own
 * flag counts.
 */
function filterWorked(filteredTotal, plainTotal) {
  const a = Number(filteredTotal), b = Number(plainTotal);
  return filteredTotal != null && plainTotal != null && isFinite(a) && isFinite(b) && b > 0 && a <= b * 0.6;
}
/** LinkedIn's own "Open to work" flag, when the result carries it. */
const isOpen = function (p) { return !!p && (p.is_open_to_work === true || p.is_recently_open_to_work === true); };
const items = function (j) { return (j && (j.items || j.data || j.results)) || (Array.isArray(j) ? j : []); };
const DEGREE = { FIRST_DEGREE: 1, SECOND_DEGREE: 2, THIRD_DEGREE: 3, OUT_OF_NETWORK: 3, DISTANCE_1: 1, DISTANCE_2: 2, DISTANCE_3: 3 };

/** Does this search result work at the firm now? Their current roles decide; when none are shown, their headline. */
function worksAt(p, firm) {
  const roles = blurbs.currentRoles(p);
  if (roles.length) return roles.some(function (r) { return firm.re.test(r.company || ""); });
  return firm.re.test(String((p && (p.headline || p.title)) || ""));
}
// Rachel, Dec 18 2026: "consultants usually move engagements about every 6 months." So when someone started what they're
// doing now says roughly when they'll next be free, and that is when to be in front of them.
const ENGAGEMENT_MONTHS = 6;
/** A start date as LinkedIn gives it ("2026-08-01", "2026-08", "Aug 2026", "8/2026", {year, month}) -> "YYYY-MM-01", or null. */
function startOf(v) {
  if (!v) return null;
  let y = null, m = 1;
  if (typeof v === "object") { y = Number(v.year); m = Number(v.month) || 1; }
  else {
    const s = String(v).trim(), iso = s.match(/^(\d{4})(?:-(\d{1,2}))?/), us = s.match(/^(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})$/), words = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
    if (iso) { y = Number(iso[1]); m = Number(iso[2]) || 1; }
    else if (us) { y = Number(us[2]); m = Number(us[1]); }
    else if (words) { y = Number(words[2]); m = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(words[1].toLowerCase()) + 1; }
  }
  if (!y || y < 1990 || y > 2100 || !(m >= 1 && m <= 12)) return null;
  return y + "-" + (m < 10 ? "0" : "") + m + "-01";
}
/** When their newest current role began: the engagement they're on now, as near as LinkedIn shows it. */
function currentStart(p) {
  const list = (p && (p.current_positions || p.work_experience || p.experience || p.positions)) || [];
  const starts = (Array.isArray(list) ? list : []).filter(function (e) { return e && !(e.end || e.end_date || e.ended_on); }).map(function (e) { return startOf(e.started_on || e.start || e.start_date); }).filter(Boolean).sort();
  return starts.length ? starts[starts.length - 1] : null;
}
/**
 * From a start date: how long they've been on it and when six months is up. Only said for a role begun in the last
 * year; an older date is how long they've been at the firm, not an engagement, and says nothing about when they're free.
 * Returns { months, freeAround: "YYYY-MM-01", soon: within 60 days either side of now } or null.
 */
function rollOff(start, nowMs) {
  const t = start ? Date.parse(String(start).slice(0, 10) + "T12:00:00Z") : NaN, now = nowMs == null ? Date.now() : nowMs;
  if (isNaN(t) || t > now) return null;
  const months = Math.floor((now - t) / (30.44 * 864e5));
  if (months > 12) return null;
  const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + ENGAGEMENT_MONTHS);
  return { months: months, freeAround: d.toISOString().slice(0, 8) + "01", soon: Math.abs(d.getTime() - now) <= 60 * 864e5 };
}

/** What we keep about them. A name LinkedIn hides ("LinkedIn Member") is kept blank: they can't be matched to Bullhorn. */
function rowOf(p, firm) {
  const roles = blurbs.currentRoles(p), here = roles.find(function (r) { return firm.re.test(r.company || ""); }) || {};
  const full = String(blurbs.name(p) || "").split(",")[0].trim(), hidden = /^linkedin member$/i.test(full) || !full;
  const parts = hidden ? [] : full.toLowerCase().replace(/[^a-z' -]+/g, " ").split(/\s+/).filter(Boolean);
  return { li_id: String(blurbs.id(p)), firm: firm.key, name: hidden ? "" : full, first: parts[0] || "", last: parts.length > 1 ? parts.slice(1).join(" ") : "",
    headline: String(p.headline || "").slice(0, 300), title: String(here.title || "").slice(0, 200), company: String(here.company || "").slice(0, 200), location: typeof p.location === "string" ? p.location.slice(0, 120) : "",
    open: isOpen(p), current_start: currentStart(p), url: p.public_profile_url || (p.public_identifier ? "https://www.linkedin.com/in/" + encodeURIComponent(p.public_identifier) : p.profile_url || p.recruiter_profile_url || ""), degree: DEGREE[p.network_distance] || null };
}

function create(deps) {
  const db = deps.db, search = deps.search, now = deps.now || Date.now;
  let busy = false;
  async function ensure() {
    await db.query("CREATE TABLE IF NOT EXISTS engine_settings (k TEXT PRIMARY KEY, v TEXT)");
    await db.query("CREATE TABLE IF NOT EXISTS firm_people (li_id TEXT NOT NULL, firm TEXT NOT NULL, name TEXT, first TEXT, last TEXT, headline TEXT, title TEXT, company TEXT, location TEXT, url TEXT, degree INTEGER, " +
      "first_seen TIMESTAMPTZ DEFAULT NOW(), last_seen TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (li_id, firm))");
    await db.query("ALTER TABLE firm_people ADD COLUMN IF NOT EXISTS open_to_work BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS open_seen TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS current_start DATE");
  }
  const get = async function (k) { const r = await db.getOne("SELECT v FROM engine_settings WHERE k=$1", [k]); return r ? r.v : null; };
  const put = function (k, v) { return db.query("INSERT INTO engine_settings (k, v) VALUES ($1,$2) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [k, v]); };
  const on = async function () { await ensure(); return (await get("firm_watch")) !== "off"; };

  const last = async function (firm) { try { return JSON.parse((await get("firmwatch:" + firm.key)) || "null"); } catch (e) { return null; } };
  /** Look at one firm: search, keep the people who work there now, remember them. Returns { found, kept, added, via }. */
  async function sweep(firm) {
    await ensure();
    const before = await last(firm), n = (before && Number(before.n)) || 0, q = queryFor(firm, n);
    const out = { firm: firm.key, query: q, found: 0, kept: 0, added: 0, via: "", problem: "" }, seen = {};
    let cursor = null, road = null, plainTotal = null;
    try {
      for (let page = 0; page < PAGES; page++) {
        const got = await search({ keywords: q }, cursor, road), j = got.data; road = got.via; out.via = road;
        const list = items(j); out.found += list.length;
        if (page === 0 && j && j.total_count != null) plainTotal = j.total_count;
        list.forEach(function (p) { const id = blurbs.id(p); if (id && !seen[id] && worksAt(p, firm)) seen[id] = rowOf(p, firm); });
        cursor = j.next_cursor || j.cursor || (j.paging && (j.paging.next_cursor || j.paging.cursor)) || null;
        if (!cursor || !list.length) break;
      }
    } catch (e) { out.problem = String(e.message || e).slice(0, 200); }
    const rows = Object.keys(seen).map(function (k) { return seen[k]; });
    out.kept = rows.length;
    if (rows.length) {
      const r = await db.getAll("INSERT INTO firm_people (li_id, firm, name, first, last, headline, title, company, location, url, degree, current_start) " +
        "SELECT li_id, firm, name, first, last, headline, title, company, location, url, degree, current_start FROM jsonb_to_recordset($1::jsonb) AS x(li_id text, firm text, name text, first text, last text, headline text, title text, company text, location text, url text, degree int, current_start date) " +
        "ON CONFLICT (li_id, firm) DO UPDATE SET last_seen=NOW(), name=COALESCE(NULLIF(EXCLUDED.name,''),firm_people.name), first=COALESCE(NULLIF(EXCLUDED.first,''),firm_people.first), last=COALESCE(NULLIF(EXCLUDED.last,''),firm_people.last), " +
        "headline=COALESCE(NULLIF(EXCLUDED.headline,''),firm_people.headline), title=COALESCE(NULLIF(EXCLUDED.title,''),firm_people.title), company=COALESCE(NULLIF(EXCLUDED.company,''),firm_people.company), " +
        "location=COALESCE(NULLIF(EXCLUDED.location,''),firm_people.location), url=COALESCE(NULLIF(EXCLUDED.url,''),firm_people.url), degree=COALESCE(EXCLUDED.degree,firm_people.degree), current_start=COALESCE(EXCLUDED.current_start,firm_people.current_start) RETURNING (xmax = 0) AS added",
        [JSON.stringify(rows).replace(/\\u0000/g, "")]);
      out.added = r.filter(function (x) { return x.added; }).length;
    }
    // Who at this firm is open to work. A person's own flag always counts. Recruiter's open-to-work filter counts only
    // when it can be shown to have filtered (filterWorked). Anyone not confirmed this look loses the mark: a wrong
    // "open to work" is worse than a missing one.
    if (!out.problem && out.via === "recruiter") {
      try {
        const open = Object.keys(seen).filter(function (k) { return seen[k].open; });
        out.flagged = open.length;
        // Every page of the filtered search, not only the first: Evergreen had 192 matches and the first page holds 100.
        let got = await search({ keywords: q, spotlights: ["OPEN_TO_WORK"] }, null, null), complete = false;
        out.filter = { total: got.data && got.data.total_count != null ? got.data.total_count : null, plain: plainTotal, worked: got.via === "recruiter" && filterWorked(got.data && got.data.total_count, plainTotal) };
        for (let page = 0; out.filter.worked && page < PAGES; page++) {
          if (got.via !== "recruiter") break; // the road changed mid-way: what came back is not filtered
          const list = items(got.data);
          list.forEach(function (p) { const id = blurbs.id(p); if (id && worksAt(p, firm) && open.indexOf(String(id)) < 0) open.push(String(id)); });
          const next = got.data.next_cursor || got.data.cursor || (got.data.paging && (got.data.paging.next_cursor || got.data.paging.cursor)) || null;
          if (!next || !list.length) { complete = true; break; }
          got = await search({ keywords: q, spotlights: ["OPEN_TO_WORK"] }, next, "recruiter");
        }
        out.filter.complete = complete;
        if (open.length) await db.query("UPDATE firm_people SET open_to_work = TRUE, open_seen = NOW() WHERE firm = $1 AND li_id = ANY($2::text[])", [firm.key, open]);
        // Marks are cleared for people this look did see and did not confirm. Someone outside this look's search keeps theirs:
        // each look asks a different way, so it can't speak for people it never saw.
        const sawAll = Object.keys(seen);
        if (!out.filter.worked || complete) await db.query("UPDATE firm_people SET open_to_work = FALSE WHERE firm = $1 AND open_to_work AND li_id = ANY($3::text[]) AND NOT (li_id = ANY($2::text[]))", [firm.key, open, sawAll]);
        out.open = open.length;
      } catch (e) { console.error("[Firm watch] open to work at " + firm.key + ": " + e.message); }
    }
    // A failed look is tried again in an hour, not tomorrow.
    // The next look takes the next angle, unless this one failed before finding anyone.
    await put("firmwatch:" + firm.key, JSON.stringify({ at: new Date(out.problem ? now() - DAY + 3600000 : now()).toISOString(), n: out.problem && !out.found ? n : n + 1, found: out.found, kept: out.kept, added: out.added, via: out.via, problem: out.problem }));
    return out;
  }
  /** The firm that has waited longest, if it has been a day. */
  async function due() {
    let pick = null, oldest = Infinity;
    for (const f of firms.FIRMS) { const l = await last(f), t = l && l.at ? Date.parse(l.at) : 0; if (now() - t >= DAY && t < oldest) { oldest = t; pick = f; } }
    return pick;
  }
  async function tick() {
    if (busy || !db.ready || !process.env.UNIPILE_API_KEY || !(await on())) return null;
    const f = await due(); if (!f) return null;
    busy = true;
    try { return await sweep(f); } finally { busy = false; }
  }
  async function summary() {
    await ensure();
    const counts = await db.getAll("SELECT firm, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE first_seen > NOW() - ($1 || ' days')::interval)::int AS fresh, COUNT(*) FILTER (WHERE open_to_work)::int AS open FROM firm_people GROUP BY firm", [String(NEW_DAYS)]);
    // Coming up on six months in their current role: begun four to eight months ago.
    const soon = await db.getAll("SELECT firm, COUNT(*)::int AS n FROM firm_people WHERE current_start BETWEEN (NOW() - INTERVAL '8 months')::date AND (NOW() - INTERVAL '4 months')::date GROUP BY firm");
    const out = [];
    for (const f of firms.FIRMS) { const c = counts.find(function (x) { return x.firm === f.key; }) || {}, l = await last(f); c.soon = (soon.find(function (x) { return x.firm === f.key; }) || {}).n || 0; out.push({ key: f.key, name: f.name, tier: f.tier, total: c.total || 0, fresh: c.fresh || 0, open: c.open || 0, soon: c.soon || 0, lookedAt: l && !l.problem ? l.at : null, problem: (l && l.problem) || "" }); }
    return { on: await on(), busy: busy, firms: out };
  }
  /** The people at one firm, newest first, with what we already know about each. */
  async function people(key) {
    await ensure();
    const rows = await db.getAll(
      "SELECT fp.li_id, fp.name, fp.headline, fp.title, fp.company, fp.location, fp.url, fp.degree, fp.first_seen, fp.last_seen, COALESCE(fp.open_to_work, FALSE) AS open_to_work, to_char(fp.current_start, 'YYYY-MM-DD') AS current_start, (fp.first_seen > NOW() - ($2 || ' days')::interval) AS fresh, " +
      "c.id AS candidate_id, c.status AS bh_status, " +
      "(SELECT string_agg(DISTINCT '#' || sc.job_id, ' ') FROM sourcing_candidates sc WHERE fp.first <> '' AND LOWER(TRIM(sc.first_name)) = fp.first AND LOWER(TRIM(SPLIT_PART(sc.last_name, ',', 1))) = fp.last AND sc.msg_status = 'sent') AS messaged " +
      "FROM firm_people fp LEFT JOIN LATERAL (SELECT id, status FROM candidates c WHERE fp.first <> '' AND fp.last <> '' AND LOWER(TRIM(c.first_name)) = fp.first AND LOWER(TRIM(c.last_name)) = fp.last ORDER BY c.id LIMIT 1) c ON TRUE " +
      "WHERE fp.firm = $1 ORDER BY COALESCE(fp.open_to_work, FALSE) DESC, fp.first_seen DESC, fp.name LIMIT 600", [key, String(NEW_DAYS)]);
    // Open to work first, then people coming up on six months, then the newest.
    const rank = function (r) { return (r.open_to_work ? 2 : 0) + (r.roll && r.roll.soon ? 1 : 0); };
    return rows.map(function (r) { return Object.assign(r, { dnu: dnc.neverContact(r.bh_status), roll: rollOff(r.current_start, now()) }); })
      .map(function (r, i) { return [r, i]; }).sort(function (a, b) { return rank(b[0]) - rank(a[0]) || a[1] - b[1]; }).map(function (x) { return x[0]; });
  }
  return { ensure: ensure, sweep: sweep, due: due, tick: tick, summary: summary, people: people, on: on, put: put };
}

function register(app, deps) {
  const w = create(deps), ok = function (res, p) { p.then(function (v) { res.json(v); }).catch(function (e) { res.status(500).json({ error: e.message }); }); };
  const firm = function (req) { return firms.FIRMS.find(function (f) { return f.key === req.params.key; }); };
  app.get("/api/firm-watch", function (req, res) { ok(res, w.summary()); });
  app.get("/api/firm-watch/:key", function (req, res) { const f = firm(req); if (!f) return res.status(404).json({ error: "No such firm" }); ok(res, w.people(f.key).then(function (rows) { return { firm: { key: f.key, name: f.name }, people: rows }; })); });
  // A look at a big firm takes minutes, longer than a web request may wait: it starts here and the card shows the result.
  const looking = {};
  app.post("/api/firm-watch/:key/sweep", function (req, res) {
    const f = firm(req); if (!f) return res.status(404).json({ error: "No such firm" });
    if (!looking[f.key]) { looking[f.key] = true; w.sweep(f).catch(function (e) { console.error("[Firm watch] " + f.key + ": " + e.message); }).then(function () { looking[f.key] = false; }); }
    res.json({ started: true, firm: f.key });
  });
  app.post("/api/firm-watch/on", function (req, res) { ok(res, w.put("firm_watch", req.body && req.body.on === false ? "off" : "on").then(function () { return w.summary(); })); });
  if (!deps.noTimer) setInterval(function () { w.tick().catch(function (e) { console.error("[Firm watch] " + e.message); }); }, 20 * 60 * 1000).unref();
  return w;
}

module.exports = { register: register, create: create, worksAt: worksAt, rowOf: rowOf, queryFor: queryFor, ANGLES: ANGLES, filterWorked: filterWorked, startOf: startOf, currentStart: currentStart, rollOff: rollOff };
