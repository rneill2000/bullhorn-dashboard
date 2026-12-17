"use strict";
// "Has the team already reached out?" The team works in its own LinkedIn Recruiter account (Anura), separate from
// Rachel's (Carex). Her login can open both, so Bella steps into the team's account, looks people up and steps back.
//
// Two searches per 20 people, not a profile each: who the team has messaged, and who exists there at all. Someone is
// "not contacted" only when we found them and they weren't among the messaged. Not found = still unchecked, and it says so.

const unipile = require("./unipile");
const overlap = require("./sourcing-overlap");

const BATCH = 20, MAX_PAGES = 3, MAX_READS = 15;
const items = function (j) { return (j && (j.data || j.items || j.results)) || (Array.isArray(j) ? j : []); };
const slug = function (u) { const m = String(u || "").match(/linkedin\.com\/in\/([^/?#]+)/i); let s = m ? m[1] : ""; try { s = decodeURIComponent(s); } catch (e) { /* keep it as it is */ } return s.toLowerCase(); };
const first = function (s) { return String(s || "").trim().split(/\s+/)[0].toLowerCase(); };
const org = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\b(inc|llc|ltd|corp|the|health|healthcare|group|consulting)\b/g, "").replace(/\s+/g, " ").trim(); };
const day = function (iso) { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "numeric", day: "numeric", year: "numeric" }); };

/** Is this search result the person on our list? "yes", "name" (same name only) or "". */
function same(c, p) {
  const a = slug(c.publicLinkedinUrl || c.linkedinUrl), b = String((p && p.public_identifier) || slug(p && (p.public_profile_url || p.profile_url)) || "").toLowerCase();
  if (a && b) return a === b ? "yes" : "";
  const n = String((p && (p.display_name || p.name)) || [p && p.first_name, p && p.last_name].filter(Boolean).join(" ")).split(",")[0].trim().split(/\s+/);
  if (n.length < 2 || first(n[0]) !== first(c.firstName) || overlap.surname(n.slice(1).join(" ")).split(" ").pop() !== overlap.surname(c.lastName).split(" ").pop()) return "";
  const mine = org(c.company), theirs = ((p && p.work_experience) || []).map(function (e) { return org(typeof e.company === "string" ? e.company : e.company && e.company.name || e.company_name); });
  return mine && theirs.indexOf(mine) >= 0 ? "yes" : "name";
}

/** Everything in a Recruiter activity section, newest first. The section's exact layout isn't documented, so look for the events themselves. */
function activity(profile) {
  const out = [];
  (function walk(x, inside) {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(function (y) { walk(y, inside); });
    const who = x.last_updated_by || x.sent_by || x.author, at = x.last_updated_at || x.last_modified_at || x.sent_at;
    if (inside && (x.event || x.status || x.content) && at) { out.push({ event: String(x.event || x.type || (x.content ? "NOTE" : "MESSAGE")), status: x.status || "", at: at, by: (who && (who.display_name || [who.first_name, who.last_name].filter(Boolean).join(" "))) || "", project: x.project_name || "", stage: x.pipeline_stage || "" }); return; }
    Object.keys(x).forEach(function (k) { walk(x[k], inside || /recruiting_activity/.test(k)); });
  })(profile, false);
  return out.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
}
const isMessage = function (a) { return /MESSAGE|INMAIL|MAIL_SENT/i.test(a.event) || /^(PENDING|ACCEPTED|DECLINED|REJECTED|AWAITING_REPLY)$/i.test(a.status); };
const ANSWER = { ACCEPTED: "replied", DECLINED: "declined", REJECTED: "declined", PENDING: "no reply yet", AWAITING_REPLY: "no reply yet" };

/** Is a team project for this job? Its number is in the name ("328 Maine Health Rev Cycle PM"). */
const forJob = function (name, jobId) { return new RegExp("(^|\\D)" + Number(jobId) + "(\\D|$)").test(String(name || "")); };

/** What to write on the card. r: {messaged:"yes"|"name"|"", found, project:{name,stage}, acts} */
function verdict(r, jobId, today) {
  const on = "Anura Recruiter checked " + today + ": ", pr = r.project && r.project.name, where = pr ? " Project: " + pr + "." : "";
  if (r.messaged === "name") return { status: "team_touched", detail: on + "the team messaged someone with this name. Check if it's the same person." };
  if (r.messaged) {
    const m = (r.acts || []).filter(isMessage)[0], ans = m && ANSWER[String(m.status).toUpperCase()];
    const said = m ? (m.by || "the team") + " messaged them " + day(m.at) + (ans ? ", " + ans : "") + "." : "the team has messaged them" + (r.project && /replied/i.test(r.project.stage || "") ? " and they replied" : "") + ". Who and when isn't read yet.";
    return { status: forJob(pr, jobId) || forJob(m && m.project, jobId) ? "on_job" : "team_touched", detail: on + said + where, whoUnread: !m };
  }
  if (!r.found) return { status: "", detail: "" };
  return { status: pr && forJob(pr, jobId) ? "team_touched" : "", detail: on + "not messaged." + where };
}

/** The old note without any earlier team check, plus the new one. */
function merge(old, detail) { return [String(old || "").replace(/\s*Anura Recruiter checked [\s\S]*$/, "").trim(), detail].filter(Boolean).join(" "); }

function create(o) {
  const acc = o.account, sleep = o.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  const state = { away: false, last: null, shape: null };
  const pause = function () { return sleep(6500); };

  async function contracts(call) {
    const l = ((await call("/" + acc() + "/linkedin/contracts", undefined, 0)).contracts || []).filter(function (c) { return !c.product || c.product === "recruiter"; });
    const label = function (c) { return String(c.name || "") + " " + String(c.description || ""); };
    return { list: l, home: l.find(function (c) { return /carex/i.test(label(c)); }), team: l.find(function (c) { return /anura/i.test(label(c)); }), now: l.find(function (c) { return c.selected; }) };
  }
  const select = async function (call, id) { const r = await call("/" + acc() + "/linkedin/contracts/" + encodeURIComponent(id) + "/select", { method: "POST" }); state.switched = { to: id, said: r && r.contract ? { id: r.contract.id, selected: r.contract.selected } : null }; };

  /** Back to Rachel's own account. Until that's confirmed, nothing else may use Recruiter. */
  async function goHome(call, id) {
    for (let i = 0; i < 3; i++) {
      try {
        await select(call, id);
        const c = await contracts(call);
        if (c.now && c.now.id === id) { await o.saveAway(null); state.away = false; unipile.strand(false); return true; }
      } catch (e) { state.homeError = unipile.explain(e); }
      await sleep(3000);
    }
    unipile.strand(true); return false;
  }
  /** After a restart: if we were in the team's account when it happened, go back before anything else runs. */
  async function recover() {
    const id = await o.getAway();
    if (!id) { unipile.strand(false); return true; }
    unipile.strand(true);
    return unipile.alone(function (pass) { return goHome(function (p, i, age) { return o.client.call(p, i, { pass: pass, takeSeat: true, maxAge: age }); }, id); });
  }

  async function search(call, body) {
    const out = []; let cursor = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const j = await call("/" + acc() + "/linkedin/recruiter/search/people?limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { method: "POST", body: JSON.stringify(body) });
      out.push.apply(out, items(j)); cursor = j.next_cursor || j.cursor || null;
      if (!cursor) break;
      await pause();
    }
    return out;
  }
  const MESSAGED = [{ type: "messages", priority: "MUST_HAVE", preferences: "ANYTIME" }];

  /** people: rows for one job. Returns { checked, messaged, unfound, problem, results: Map(id -> verdict) }. */
  function check(people, jobId) {
    return unipile.alone(async function (pass) {
      const call = function (p, i, age) { return o.client.call(p, i, { pass: pass, takeSeat: true, maxAge: age }); };
      const out = { checked: 0, messaged: 0, unfound: 0, problem: "", results: new Map() };
      const today = day(o.now ? o.now() : Date.now()).replace(/\/\d+$/, "");
      let home = null;
      try {
        const c = await contracts(call); state.contracts = c.list.map(function (x) { return { name: x.name, selected: x.selected }; });
        if (!c.home || !c.team || c.home.id === c.team.id) { out.problem = "Bella's LinkedIn sign-in doesn't show both Recruiter accounts"; return out; }
        home = c.home.id;
        await o.saveAway(home); state.away = true; // written down first, so a crash can be undone
        await select(call, c.team.id);
        const there = await contracts(call);
        if (!there.now || there.now.id !== c.team.id) { out.problem = "LinkedIn didn't switch to the team's account"; return out; }
        // The team has messaged plenty of people. If this comes back empty the filter isn't working, and "nobody" would be a lie.
        if (!items(await call("/" + acc() + "/linkedin/recruiter/search/people?limit=1", { method: "POST", body: JSON.stringify({ recruiting_activity: MESSAGED }) })).length) { out.problem = "The team's message history didn't come up"; return out; }
        const reads = [];
        for (let i = 0; i < people.length; i += BATCH) {
          const some = people.slice(i, i + BATCH), uniq = function (l) { return l.filter(function (x, k) { return x && l.indexOf(x) === k; }); };
          const names = { first_name: uniq(some.map(function (c) { return String(c.firstName || "").trim().split(/\s+/)[0]; })), last_name: uniq(some.map(function (c) { return overlap.surname(c.lastName); })) };
          await pause(); const hit = await search(call, Object.assign({ recruiting_activity: MESSAGED }, names));
          await pause(); const all = await search(call, Object.assign({ keywords: "Epic" }, names));
          const here = await contracts(call); // still there? Another sign-in could have moved us.
          if (!here.now || here.now.id !== c.team.id) { out.problem = "LinkedIn left the team's account partway"; break; }
          some.forEach(function (c) {
            const find = function (l, how) { return l.find(function (p) { return same(c, p) === how; }); };
            const m = find(hit, "yes"), f = m || find(all, "yes"), maybe = !f && find(hit, "name"), p = f || maybe;
            const r = { c: c, p: p, messaged: m ? "yes" : maybe ? "name" : "", found: !!f, project: p && p.hiring_project ? { name: p.hiring_project.name, stage: p.hiring_project.pipeline_stage } : null };
            reads.push(r);
          });
        }
        // Who and when, for the ones the team messaged. If today's profile reads are used up, say so on the card.
        let n = 0;
        for (const r of reads.filter(function (x) { return x.messaged === "yes" && x.p && x.p.id; })) {
          if (n++ >= MAX_READS) break;
          try { await pause(); const full = await call("/" + acc() + "/users/" + encodeURIComponent(r.p.id) + "?with_sections=linkedin_recruiting_activity&variant=linkedin_recruiter", undefined, 0); r.acts = activity(full); if (!r.acts.length) state.shape = shape(full); }
          catch (e) { state.readError = unipile.explain(e); if (e.rateLimited || e.sessionConflict) break; }
        }
        reads.forEach(function (r) { const v = verdict(r, jobId, today); if (v.detail) { out.checked++; if (r.messaged) out.messaged++; } else out.unfound++; out.results.set(r.c.id, v); });
      } catch (e) { out.problem = unipile.explain(e); }
      finally { if (home && state.away && !(await goHome(call, home))) out.problem = "Couldn't get back to your own Recruiter account, so sending is paused"; state.last = { at: new Date().toISOString(), jobId: jobId, people: people.length, checked: out.checked, messaged: out.messaged, unfound: out.unfound, problem: out.problem }; }
      return out;
    });
  }
  return { check: check, recover: recover, state: state, look: function () { return contracts(function (p, i, age) { return o.client.call(p, i, { maxAge: age }); }); } };
}
/** Field names only, never anyone's details: enough to see what LinkedIn sends back. */
function shape(x, depth) { if (Array.isArray(x)) return x.length ? [shape(x[0], (depth || 0) + 1)] : []; if (!x || typeof x !== "object") return typeof x; if ((depth || 0) > 5) return "…"; const o = {}; Object.keys(x).forEach(function (k) { o[k] = shape(x[k], (depth || 0) + 1); }); return o; }

function register(app, deps) {
  const db = deps.db;
  let ready = null, busy = false, retryAt = 0;
  const ensure = function () { return ready || (ready = (async function () { await db.query("CREATE TABLE IF NOT EXISTS engine_settings (k TEXT PRIMARY KEY, v TEXT)"); await db.query("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS team_checked_at TIMESTAMPTZ"); })().catch(function (e) { ready = null; throw e; })); };
  const get = async function (k) { await ensure(); const r = await db.getOne("SELECT v FROM engine_settings WHERE k=$1", [k]); return (r && r.v) || null; };
  const put = async function (k, v) { await ensure(); await db.query("INSERT INTO engine_settings (k,v) VALUES ($1,$2) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [k, v || ""]); };
  const t = create({ client: deps.client, account: deps.account, sleep: deps.sleep, now: deps.now, getAway: function () { return get("li_away"); }, saveAway: function (v) { return put("li_away", v); } });
  unipile.strand(true); // until we know which account we're in
  unipile.guardSends(async function () { return !!(await get("li_away")); }); // another copy of the app may be the one that's away

  const unchecked = function (c) { return c.source === "linkedin" && c.reviewStatus !== "skipped" && (!/Anura Recruiter checked/.test(c.overlapDetail || "") || /isn't read yet/.test(c.overlapDetail || "")); };
  async function runJob(jobId, opts) {
    if (busy) return { busy: true };
    busy = true;
    try {
      await ensure();
      const only = opts && opts.ids, rows = (await db.getSourcingForJob(jobId)).filter(function (c) { return only ? only.indexOf(c.id) >= 0 : unchecked(c); });
      if (!rows.length) return { checked: 0, people: 0 };
      const r = await t.check(rows, jobId);
      for (const c of rows) {
        const v = r.results.get(c.id); if (!v) continue;
        if (v.detail && !(opts && opts.dry)) await db.updateSourcingCandidate(c.id, { overlapStatus: overlap.stronger(c.overlapStatus === "unchecked" ? "clear" : c.overlapStatus, v.status || "clear"), overlapDetail: merge(c.overlapDetail, v.detail) });
        if (!(opts && opts.dry)) await db.query("UPDATE sourcing_candidates SET team_checked_at=NOW() WHERE id=$1", [c.id]);
      }
      return { people: rows.length, checked: r.checked, messaged: r.messaged, unfound: r.unfound, problem: r.problem, results: rows.map(function (c) { const v = r.results.get(c.id) || {}; return { id: c.id, name: c.name || c.firstName + " " + c.lastName, status: v.status || "", detail: v.detail || "" }; }) };
    } finally { busy = false; }
  }
  /** By itself: lists with someone nobody has looked up in the team's account. Anyone not found is tried again a day later. */
  async function tick() {
    if (busy || !db.ready || Date.now() < retryAt || (await get("team_check")) !== "on") return null;
    const j = await db.getOne("SELECT job_id FROM sourcing_candidates WHERE source='linkedin' AND COALESCE(review_status,'pending') <> 'skipped' AND created_at > NOW() - INTERVAL '30 days' AND overlap_status IS NOT NULL" +
      " AND (COALESCE(overlap_detail,'') NOT LIKE '%Anura Recruiter checked%' OR overlap_detail LIKE '%isn''t read yet%') AND (team_checked_at IS NULL OR team_checked_at < NOW() - INTERVAL '1 day') GROUP BY job_id ORDER BY MAX(created_at) DESC LIMIT 1");
    if (!j) return null;
    const r = await runJob(j.job_id);
    if (r.problem) retryAt = Date.now() + 60 * 60000;
    return r;
  }
  let last = {};
  if (app) {
    app.get("/api/team-check", async function (req, res) { try { res.json({ on: (await get("team_check")) === "on", busy: busy, state: t.state, result: last }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.get("/api/team-check/accounts", async function (req, res) { try { const c = await t.look(); res.json({ accounts: c.list.map(function (x) { return { id: x.id, name: x.name, description: x.description, selected: x.selected }; }), home: c.home && c.home.name, team: c.team && c.team.name }); } catch (e) { res.status(502).json({ error: unipile.explain(e) }); } });
    app.post("/api/team-check/on", async function (req, res) { try { await put("team_check", req.body && req.body.on ? "on" : "off"); res.json({ on: !!(req.body && req.body.on) }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.post("/api/team-check/:jobId(\\d+)", function (req, res) {
      if (busy) return res.json({ busy: true });
      const b = req.body || {}; last = { running: true };
      runJob(Number(req.params.jobId), { ids: Array.isArray(b.ids) ? b.ids.map(Number) : null, dry: !!b.dry }).then(function (r) { last = r; }).catch(function (e) { last = { problem: e.message }; });
      res.json({ started: true });
    });
  }
  if (!deps.noTimer) {
    // First thing after a start: make sure Recruiter is on Rachel's own account.
    let home = false, trying = false;
    const back = async function () { if (home || trying || !db.ready) return; trying = true; try { home = await t.recover(); } catch (e) { console.error("[Team check] " + e.message); } finally { trying = false; } };
    setInterval(function () { if (t.state.away && !busy) home = false; back(); }, 5000).unref();
    setInterval(function () { if (home) tick().catch(function (e) { console.error("[Team check] " + e.message); }); }, 60000).unref();
  }
  return { runJob: runJob, tick: tick, recover: t.recover, state: t.state };
}

module.exports = { register: register, create: create, same: same, activity: activity, verdict: verdict, merge: merge, forJob: forJob };
