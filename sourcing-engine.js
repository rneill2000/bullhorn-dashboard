"use strict";
// Bella's sourcing, on the server. No Mac, no Chrome, no hourly wait.
//
// Every minute: take the oldest queued "find people" request and build the pipeline:
//   1. Read the job (description, not placeholder fields) -> the main app, search words.
//   2. Our own A/B pool first (grade study facts), scored with a-score.js.
//   3. LinkedIn Recruiter search through Unipile; read each person's full profile;
//      hard rules (credentialed, trainers, not certified); Claude extracts the same facts; scored.
//   4. Overlap: already on this job / works at a client / team already reached out -> dropped or flagged.
//   5. Best people go to the review list (Today shows "#457: 18 new people").
//
// POST /api/sourcing-engine/dry-run {jobId}  -> runs it, writes nothing, returns the list (for checking).
// POST /api/sourcing-engine/enable {on}       -> turn the background worker on/off (stored in the DB).

const aScore = require("./a-score");
const rules = require("./sourcing-rules");
const overlap = require("./sourcing-overlap");
const unipile = require("./unipile");

const MODEL = process.env.SOURCING_MODEL || "claude-sonnet-5-5";
const UNI = function () { return (process.env.UNIPILE_BASE || "https://api.unipile.com/v2").replace(/\/+$/, ""); };
const ACC = function () { return process.env.UNIPILE_ACCOUNT_ID || "acc_01m9xn4tm6fq8am028bf3metcm"; };
const MAX_PROFILES = 40;   // LinkedIn reads per job; keeps us well under human-scale limits
const KEEP = 25;           // people put in front of Rachel per run

const client = unipile.create({ base: UNI, account: ACC, key: function () { return process.env.UNIPILE_API_KEY; } });
const uni = function (path, init) { return client.call(path, init, { takeSeat: true }); };
// All jobs share one line for profile reads: Unipile allows 10 a minute on that route.
const paced = unipile.pacer(6500, 3000);
const items = function (j) { return (j && (j.items || j.data || j.results)) || (Array.isArray(j) ? j : []); };

async function claude(system, user, maxTokens) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens || 4000, system: system, messages: [{ role: "user", content: user }] }),
  });
  if (!r.ok) throw new Error("AI " + r.status);
  const j = await r.json();
  const text = (j.content || []).filter(function (c) { return c.type === "text"; }).map(function (c) { return c.text; }).join("");
  const m = text.match(/\{[\s\S]*\}/);
  return { data: JSON.parse(m ? m[0] : text), usage: j.usage || {} };
}
const strip = function (s) { return String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(); };

const JOB_SYS = "You read an Epic healthcare IT job for a senior Epic recruiter. The title and the internal notes win when the public posting disagrees with them (postings get copied from other jobs). Rachel's must-haves win over everything. Return ONLY JSON: {\"app\":\"the one Epic application this role needs, e.g. Resolute HB\",\"apps\":[\"every Epic application the notes say would fit, e.g. Resolute HB, Resolute PB, Cadence, Prelude, HIM for a revenue cycle PM; just the one when only one fits\"],\"role\":\"analyst|pm|architect|lead|other\",\"searches\":[\"2-3 short LinkedIn Recruiter keyword searches, e.g. 'Epic Resolute Hospital Billing analyst certified'; for a pm role every search must say project manager or program manager\"],\"mustHave\":[\"short list\"],\"facts\":\"2-3 lines a recruiter can say to a candidate: work, remote/onsite, start, length. Ignore rate.\"}";
const PERSON_SYS = [
  "You read one LinkedIn profile for Anura Connect, an Epic consulting firm, and extract facts only from the text. Never guess; use null when unknown.",
  "'Credentialed' (e.g. 'Credentialed in Resolute HB') is a TRAINER credential, not certification. Trainer, ATE, go-live support and super user are not analyst roles. Epic alumni = Epic Systems was their employer.",
  "Return ONLY JSON: {\"firstName\":\"\",\"lastName\":\"\",\"title\":\"current title\",\"company\":\"current employer\",\"location\":\"\",\"mainApp\":\"\",\"certifications\":[\"Epic certs only\"],\"credentialed\":bool,\"trainerHistory\":bool,\"roleType\":\"analyst|consultant|lead|pm|program_manager|architect|trainer|ate_go_live|support|non_epic|other\",\"epicAlumni\":bool,\"epicRole\":\"implementation|application|technical_services|qa|trainer|other|null\",\"epicLeftDate\":\"YYYY-MM or null\",\"currentType\":\"health_system_fte|consultant_w2|independent_1099|firm_fte|epic|other|unknown\",\"competitorFirms\":[],\"lastHandsOnBuild\":\"YYYY-MM or 'current' for the JOB's app\",\"stints\":{\"count\":n,\"avgMonths\":n,\"under6mo\":n},\"currentRoles\":[{\"title\":\"\",\"company\":\"\",\"employmentType\":\"\"}],\"summary\":\"one line a recruiter would say about them\",\"concerns\":[\"...\"],\"ask\":[\"1-2 questions for a screen\"]}",
].join("\n");

/** Everything we know about a job, most trusted first. */
function jobText(j, mustHaves) {
  const inside = strip(j.description).slice(0, 5000), pub = strip(j.public_description).slice(0, 3000);
  return ["JOB #" + j.id + ": " + j.title + " for " + (j.client_name || "?"),
    mustHaves && "RACHEL'S MUST-HAVES: " + String(mustHaves).slice(0, 1000),
    inside && "INTERNAL NOTES:\n" + inside,
    pub && pub !== inside && "PUBLIC POSTING:\n" + pub].filter(Boolean).join("\n\n");
}

/** The one line Rachel sees when a search finishes. LinkedIn trouble is said out loud, never hidden. */
function doneNote(r) {
  const a = r.people.filter(function (c) { return c.band === "A"; }).length;
  const li = (r.stats && r.stats.linkedin) || {};
  const n = "Read " + r.considered + ", kept " + r.people.length + " (" + a + " look like your A's). App: " + (r.job.app || "?") + ".";
  if (!li.problem) return n;
  return (li.read ? "LinkedIn stopped after " + li.read + " profiles: " : "LinkedIn search didn't work, so these are Bullhorn people only: ") + li.problem + ". " + n;
}

function flatten(p) {
  const out = [];
  const push = function (v) { if (v != null && String(v).trim()) out.push(String(v).trim()); };
  push([p.first_name, p.last_name].filter(Boolean).join(" ")); push(p.headline); push(p.location); push(p.summary || p.about);
  (p.work_experience || p.experience || p.experiences || []).forEach(function (e) {
    push([e.position || e.title, e.company || e.company_name, [e.start, e.end].filter(Boolean).join("-") || e.date_range, e.description].filter(Boolean).join(" | "));
  });
  (p.certifications || []).forEach(function (c) { push("Certification: " + [c.name, c.organization || c.authority].filter(Boolean).join(" - ")); });
  const t = out.join("\n");
  return t.length > 200 ? t : JSON.stringify(p).slice(0, 12000);
}

module.exports = function registerSourcingEngine(app, deps) {
  const db = deps.db;
  const active = new Set(); // job ids being worked; a recruiter keeps ~3 roles moving
  const MAX_JOBS = 3;
  let busy = false;
  const progress = {}; // jobId -> { step, done, total, at }
  const step = function (jobId, text, done, total) { progress[jobId] = { step: text, done: done || 0, total: total || 0, at: new Date().toISOString() }; };

  async function ensure() { await db.query("CREATE TABLE IF NOT EXISTS engine_settings (k TEXT PRIMARY KEY, v TEXT)"); }
  async function enabled() { await ensure(); const r = await db.getOne("SELECT v FROM engine_settings WHERE k='sourcing'"); return r ? r.v === "on" : false; }

  async function readJob(jobId, mustHaves) {
    const j = await db.getOne("SELECT id, title, client_name, type, description, public_description FROM jobs WHERE id = $1", [jobId]);
    if (!j) throw new Error("job " + jobId + " not found");
    const r = await claude(JOB_SYS, jobText(j, mustHaves), 2000);
    return Object.assign({ id: j.id, title: j.title, client: j.client_name, type: j.type }, r.data);
  }

  async function poolCandidates(job, clients) {
    // Our own A/B people whose main app matches, scored with what made Rachel's A's A's.
    const rows = await db.getAll(
      "SELECT c.id, c.first_name, c.last_name, c.occupation, c.company_name, c.date_available, gs.grade, gs.data FROM grade_study gs JOIN candidates c ON c.id = gs.candidate_id " +
      "WHERE gs.grade IN ('A','B') AND gs.error IS NULL AND gs.data IS NOT NULL");
    const out = [];
    const st = { graded: rows.length, appMatch: 0, out: {}, laterAvail: 0 };
    for (const r of rows) {
      const f = Object.assign({}, r.data || {}, { grade: r.grade });
      if (!f.title) f.title = r.occupation;
      if (!aScore.fitsJob(f.mainApp, job) && !(f.certifications || []).some(function (c) { return aScore.fitsJob(c, job); }) && !Object.keys(f.buildYears || {}).some(function (a) { return aScore.fitsJob(a, job); })) continue;
      st.appMatch++;
      const sc = aScore.score(f, job);
      if (sc.out) { st.out[sc.out] = (st.out[sc.out] || 0) + 1; continue; }
      const avail = r.date_available ? Number(r.date_available) : null;
      if (avail && avail > Date.now() + 120 * 864e5) { st.laterAvail++; continue; } // not free for 4+ months
      out.push({ source: "bullhorn", candidateId: r.id, firstName: r.first_name, lastName: r.last_name, title: r.occupation, company: r.company_name || f.currentEmployer,
        score: sc.score, band: sc.band, why: sc.why, facts: f, availableMs: avail });
    }
    poolCandidates.stats = st;
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 15);
  }

  async function linkedinCandidates(job, clients, budget, onProgress) {
    const seen = new Set(); const hits = [];
    const st = linkedinCandidates.stats = { searches: [], read: 0, failed: 0, out: {}, aiFail: 0, client: 0, problem: "" };
    let stop = false;
    for (const q of (job.searches || []).slice(0, 3)) {
      try {
        const j = await uni("/" + ACC() + "/linkedin/recruiter/search/people?limit=50", { method: "POST", body: JSON.stringify({ keywords: q }) });
        const list = items(j);
        st.searches.push({ q: q, hits: list.length, total: j.paging && (j.paging.total_count || j.paging.total), keys: list[0] ? Object.keys(list[0]).slice(0, 12) : Object.keys(j).slice(0, 8) });
        for (const p of list) { const id = p.id || p.provider_id || p.member_id || p.public_identifier; if (id && !seen.has(id)) { seen.add(id); hits.push(p); } }
      } catch (e) { st.searches.push({ q: q, error: e.message.slice(0, 300) }); st.lastError = unipile.explain(e); }
    }
    if (!hits.length && st.lastError) st.problem = st.lastError;
    const out = [];
    const queue = hits.slice(0, budget);
    let k = 0, finished = 0;
    await Promise.all([0, 1, 2, 3].map(async function () { while (k < queue.length && !stop) { const p = queue[k++]; await one(p); finished++; if (onProgress) onProgress(finished, queue.length); } }));
    return out;
    async function one(p) {
      const id = p.id || p.provider_id || p.member_id || p.public_identifier;
      let full = null;
      // No full profile, no judgment: a search stub has no certifications, so it would read as "not certified".
      try { full = await paced(function () { if (stop) throw new Error("stopped"); return uni("/" + ACC() + "/users/" + encodeURIComponent(id) + "?with_sections=linkedin_*"); }); }
      catch (e) {
        if (!stop && (e.rateLimited || e.sessionConflict || e.status === 401)) { stop = true; st.problem = unipile.explain(e); }
        st.failed++; return;
      }
      const text = flatten(full || p).slice(0, 9000);
      st.read++;
      const quick = rules.hardExclude({ profileText: text, headline: p.headline || p.title });
      if (quick) { st.out[quick] = (st.out[quick] || 0) + 1; return; }
      let f;
      try { f = (await claude(PERSON_SYS, "THE JOB'S APP: " + job.app + "\nPROFILE:\n" + text, 3000)).data; } catch (e) { st.aiFail++; return; }
      const sc = aScore.score(f, job);
      if (sc.out) { st.out[sc.out] = (st.out[sc.out] || 0) + 1; return; }
      const employer = f.company || "";
      if (clients.some(function (c) { return c && employer && (employer.toLowerCase().indexOf(String(c).toLowerCase()) >= 0); })) { st.client++; return; }
      out.push({ source: "linkedin", firstName: f.firstName || p.first_name, lastName: f.lastName || p.last_name, title: f.title || p.headline, company: employer, location: f.location || p.location,
        linkedinUrl: p.recruiter_profile_url || p.profile_url || (full && full.profile_url) || null, publicLinkedinUrl: p.public_profile_url || (full && full.public_profile_url) || null,
        currentRoles: f.currentRoles || [], score: sc.score, band: sc.band, why: sc.why, facts: f });
    }
  }

  async function build(jobId, mustHaves) {
    const clients = deps.getClients ? (await deps.getClients().catch(function () { return []; })).map(function (c) { return c.name || c; }) : [];
    step(jobId, "Reading the job");
    const job = await readJob(jobId, mustHaves);
    step(jobId, "Checking your A/B people for " + (job.app || "this role"));
    const pool = await poolCandidates(job, clients);
    step(jobId, "Searching LinkedIn Recruiter");
    const li = process.env.UNIPILE_API_KEY ? await linkedinCandidates(job, clients, MAX_PROFILES, function (d, t) { step(jobId, "Reading LinkedIn profiles", d, t); }) : [];
    step(jobId, "Checking who the team already contacted");
    let all = pool.concat(li).sort(function (a, b) { return b.score - a.score; });
    // Overlap: on this job already / team already reached out (Bullhorn submissions + other jobs' outreach).
    const ctx = await db.getSourcingOverlapContext(jobId, all).catch(function () { return null; });
    all = all.map(function (c) {
      const o = ctx ? overlap.overlapFor({ candidateId: c.candidateId, linkedinUrl: c.linkedinUrl, firstName: c.firstName, lastName: c.lastName, company: c.company }, ctx) : { status: "clear", reasons: [] };
      return Object.assign(c, { overlap: o });
    }).filter(function (c) { return !overlap.blocked(c.overlap); });
    return { job: job, people: all.slice(0, KEEP), considered: pool.length + li.length, stats: { pool: poolCandidates.stats, linkedin: linkedinCandidates.stats } };
  }

  function toRow(c) {
    const f = c.facts || {};
    return { firstName: c.firstName, lastName: c.lastName, source: c.source, title: c.title, company: c.company, location: c.location,
      linkedinUrl: c.linkedinUrl, publicLinkedinUrl: c.publicLinkedinUrl, candidateId: c.candidateId, currentRoles: c.currentRoles,
      overlapStatus: c.overlap.status, overlapDetail: (c.overlap.reasons || []).join(" "),
      certs: (f.certifications || []).join(", "),
      aiRead: { verdict: c.band === "A" ? "strong" : c.band === "B" ? "maybe" : "no", score: c.score, why: c.why, summary: f.summary || f.whyThisGrade || c.why,
        lastInApp: f.lastHandsOnBuild || null, concerns: f.concerns || f.redFlags || [], ask: f.ask || [] } };
  }

  async function runOne() {
    if (active.size >= MAX_JOBS || !db.ready || !(await enabled())) return;
    // Claim one queued job atomically so parallel workers never take the same one.
    const req = await db.getOne("UPDATE sourcing_requests SET status='running', started_at=NOW() WHERE id = (SELECT id FROM sourcing_requests WHERE status='queued' AND job_id > 0 AND NOT (job_id = ANY($1::int[])) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *", [Array.from(active)]);
    if (!req) return;
    active.add(req.job_id); busy = true;
    try {
      const r = await build(req.job_id, req.must_haves);
      const res = await db.bulkAddSourcing(req.job_id, r.people.map(toRow), null, "Bella");
      await db.query("UPDATE sourcing_requests SET status='done', finished_at=NOW(), added=$2, note=$3 WHERE id=$1",
        [req.id, res.added, doneNote(r)]);
    } catch (e) {
      await db.query("UPDATE sourcing_requests SET status='failed', finished_at=NOW(), note=$2 WHERE id=$1", [req.id, "Needs you: sourcing hit an error (" + e.message.slice(0, 160) + ")"]);
    } finally { active.delete(req.job_id); busy = active.size > 0; delete progress[req.job_id]; }
  }
  // After a restart nothing is really running: put orphaned jobs back in line.
  setTimeout(function () { if (db.ready) db.query("UPDATE sourcing_requests SET status='queued' WHERE status='running' AND job_id > 0").catch(function () {}); }, 20000);
  setInterval(function () { for (let i = 0; i < MAX_JOBS; i++) runOne().catch(function (e) { console.error("[Sourcing] " + e.message); }); }, 30 * 1000).unref();

  // Test run: starts in the background, writes nothing; GET the same path with ?jobId= for the result.
  const dry = {};
  app.post("/api/sourcing-engine/dry-run", function (req, res) {
    const jobId = Number(req.body && req.body.jobId);
    if (!jobId) return res.status(400).json({ error: "jobId required" });
    dry[jobId] = { running: true, startedAt: new Date().toISOString() };
    build(jobId).then(function (r) {
      dry[jobId] = { running: false, job: r.job, considered: r.considered, stats: r.stats, people: r.people.map(function (c) { return { name: c.firstName + " " + c.lastName, source: c.source, title: c.title, company: c.company, score: c.score, band: c.band, why: c.why, overlap: c.overlap.status }; }) };
    }).catch(function (e) { dry[jobId] = { running: false, error: e.message }; });
    res.json({ started: true });
  });
  app.get("/api/sourcing-engine/dry-run", function (req, res) { res.json(dry[Number(req.query.jobId)] || { none: true }); });
  app.post("/api/sourcing-engine/enable", async function (req, res) {
    try { await ensure(); const on = !!(req.body && req.body.on); await db.query("INSERT INTO engine_settings (k,v) VALUES ('sourcing',$1) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [on ? "on" : "off"]); res.json({ on: on }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
  // What Bella is doing right now, for Today.
  app.get("/api/sourcing-engine/progress", async function (req, res) {
    try {
      const rows = await db.getAll("SELECT r.id, r.job_id, r.status, r.created_at, r.started_at, j.title, j.client_name FROM sourcing_requests r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.status IN ('queued','running') AND r.job_id > 0 ORDER BY r.id");
      res.json({ on: await enabled(), jobs: rows.map(function (r, i) { return { id: r.id, jobId: r.job_id, title: r.title, client: r.client_name, status: r.status, place: i, progress: progress[r.job_id] || null, startedAt: r.started_at }; }) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  // Every job Bella has a pipeline for, with where people are.
  app.get("/api/bella-pipelines", async function (req, res) {
    try {
      const rows = await db.getAll(
        "SELECT sc.job_id, j.title, j.client_name, COUNT(*)::int AS total," +
        " COUNT(*) FILTER (WHERE COALESCE(sc.review_status,'pending')='pending' AND COALESCE(sc.overlap_status,'') NOT IN ('on_job','client'))::int AS to_review," +
        " COUNT(*) FILTER (WHERE sc.review_status='approved')::int AS approved," +
        " COUNT(*) FILTER (WHERE sc.msg_status='sent')::int AS messaged," +
        " COUNT(*) FILTER (WHERE sc.msg_replied_at IS NOT NULL OR sc.stage IN ('talking','screened','submitted'))::int AS replied," +
        " MAX(sc.created_at) AS last_added" +
        " FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id = sc.job_id GROUP BY sc.job_id, j.title, j.client_name HAVING MAX(sc.created_at) > NOW() - INTERVAL '30 days' ORDER BY MAX(sc.created_at) DESC NULLS LAST LIMIT 30");
      res.json({ jobs: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get("/api/sourcing-engine/status", async function (req, res) {
    try { res.json({ on: await enabled(), busy: busy }); } catch (e) { res.status(500).json({ error: e.message }); }
  });
};
module.exports.flatten = flatten;
module.exports.jobText = jobText;
module.exports.doneNote = doneNote;
