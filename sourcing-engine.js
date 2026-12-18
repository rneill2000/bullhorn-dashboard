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
const blurbs = require("./blurb-triage");
const clientMatch = require("./client-match");
const roleNotes = require("./role-notes");
const peopleDb = require("./people-db");
const profileBudget = require("./profile-budget");
const dnc = require("./do-not-contact");
const gradeStudy = require("./grade-study");
const epicApps = require("./epic-apps");
const jobBrief = require("./job-brief");
const firmWatchLib = require("./firm-watch");

/** r: a Bullhorn row with its certification fields. True when one of the certifications listed is the job's own app. */
function ungradedFit(r, job) {
  return String((r.custom_text1 || "") + "," + (r.custom_text2 || "")).split(/[,;\n]+/).some(function (c) { return aScore.sameApp(c.trim(), job.app); });
}

const MODEL = process.env.SOURCING_MODEL || "claude-sonnet-5-5";
const UNI = function () { return (process.env.UNIPILE_BASE || "https://api.unipile.com/v2").replace(/\/+$/, ""); };
const ACC = function () { return process.env.UNIPILE_ACCOUNT_ID || "acc_01m9xn4tm6fq8am028bf3metcm"; };
const MAX_PROFILES = 40;   // profiles opened per job, best blurbs first (LinkedIn-safe: about 100 a day for the account)
const MAX_HITS = 400;      // blurbs skimmed per job; these don't count as profile reads
const MAX_AGAIN = 4;       // search calls for a repeat look: LinkedIn allows about 100 a day for everything
const ENOUGH = 20;         // stop opening profiles once this many good people are found
const STALE_MS = 90 * 864e5; // a remembered profile older than this is read again before she suggests them
const POOL = 20;           // Bullhorn people kept per run, best first
const MAX_UNGRADED = 30;   // ungraded Bullhorn people read per run (resume and notes); each is read once, then remembered
const KEEP = 25;           // people put in front of Rachel per run

const client = unipile.create({ base: UNI, account: ACC, key: function () { return process.env.UNIPILE_API_KEY; } });
const uni = function (path, init) { return client.call(path, init, { takeSeat: true }); };
// All jobs share one line for profile reads: Unipile allows 10 a minute on that route.
const paced = unipile.pacer(6500, 3000);
const pacedSearch = unipile.pacer(6500, 2000);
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

const JOB_SYS = epicApps.GUIDE + "\n\nYou read an Epic healthcare IT job for a senior Epic recruiter: the job's fields, the internal description, every note our team wrote about the opportunity, and the public posting. Read all of it; a must-have is often only in a note. A note about one candidate (a submission, a why-me, client feedback on a person) tells you what the client wants or turned down, not what the job is. The title and the internal notes win when the public posting disagrees with them (postings get copied from other jobs). Rachel's must-haves win over everything. Return ONLY JSON: {\"app\":\"the one Epic application this role needs, e.g. Resolute HB\",\"apps\":[\"the applications a person could have as their MAIN skill and still fit. For an analyst or build role that is just the one app, unless the job itself says another is acceptable in its place: people are skilled in one application even when they hold several certifications (a PB analyst is not an HB analyst, a Cadence analyst is not a MyChart analyst), and an app the job only touches on the side does not count. A revenue cycle PM can come from Resolute HB, Resolute PB, Cadence, Prelude or HIM\"],\"role\":\"analyst|pm|architect|lead|other\",\"titles\":[\"4-6 job titles people who do this job have on LinkedIn, plain titles with no booleans, e.g. Epic Project Manager, Program Manager, Implementation Manager\"],\"searches\":[\"4-5 different LinkedIn Recruiter boolean keyword searches, broad to narrow, each covering people the others miss: other names for the app, each app that fits, other titles for the role, consulting firms, and one for the build work itself (the app with build OR configuration OR implementation). Short, e.g. 'Epic AND (\\\"Resolute HB\\\" OR \\\"Hospital Billing\\\") AND (analyst OR consultant)'. For a pm role every search must include (\\\"project manager\\\" OR \\\"program manager\\\")\"],\"mustHave\":[\"every requirement a candidate can't be presented without, each in a few plain words: certifications, the hands-on work, years, time zone or onsite days, start date, tax status. Only what the job says; never invent one\"],\"keyPoints\":[\"3-6 things that make this job this job: the project, the specific work, who they work with, what the client turned down or asked for in the notes\"],\"facts\":\"2-3 lines a recruiter can say to a candidate: work, remote/onsite, start, length. Ignore rate.\"}";
const PERSON_SYS = [
  epicApps.GUIDE, "",
  "You read one LinkedIn profile for Anura Connect, an Epic consulting firm, and extract facts only from the text. Never guess; use null when unknown.",
  "A certification is not build: Epic's own staff are often certified in applications they never worked in. mainApp is the application their work history shows them building in most, not the first certification listed.",
  "'Credentialed' (e.g. 'Credentialed in Resolute HB') is a TRAINER credential, not certification. Trainer, ATE, go-live support and super user are not analyst roles. Epic alumni = Epic Systems was their employer.",
  "Return ONLY JSON: {\"firstName\":\"\",\"lastName\":\"\",\"title\":\"current title\",\"company\":\"current employer\",\"location\":\"\",\"mainApp\":\"\",\"certifications\":[\"Epic certs only\"],\"credentialed\":bool,\"trainerHistory\":bool,\"roleType\":\"analyst|consultant|lead|pm|program_manager|architect|trainer|ate_go_live|support|non_epic|other\",\"epicAlumni\":bool,\"epicRole\":\"implementation|application|technical_services|qa|trainer|other|null\",\"epicLeftDate\":\"YYYY-MM or null\",\"currentType\":\"health_system_fte|consultant_w2|independent_1099|firm_fte|epic|other|unknown\",\"competitorFirms\":[\"Epic consulting firms they work or worked for, by name, e.g. Medix, Evergreen Healthcare Partners, Incisive, Health Data Movers, Pivot Point, Nordic, Tegria\"],\"lastHandsOnBuild\":\"YYYY-MM or 'current': the last time the profile shows them building or configuring the JOB's app itself; null when it only shows the certification or work in other apps\",\"stints\":{\"count\":n,\"avgMonths\":n,\"under6mo\":n},\"currentRoles\":[{\"title\":\"\",\"company\":\"\",\"employmentType\":\"\"}],\"summary\":\"one line a recruiter would say about them\",\"concerns\":[\"...\"],\"ask\":[\"1-2 questions for a screen\"]}",
].join("\n");

/** Everything we know about a job, most trusted first (job-brief.js: the one place that builds it). */
const jobText = jobBrief.text;

/** Job titles first: that search found the best people. Her 1st connections, then everyone, then keyword searches. */
function searchPlan(job) {
  const titles = (Array.isArray(job.titles) ? job.titles : []).map(function (t) { return String(t || "").trim(); }).filter(Boolean).slice(0, 6);
  const apps = [job.app].concat(job.apps || []).filter(Boolean).map(function (a) { return String(a).replace(/^(epic|resolute)\s+/i, "").replace(/"/g, "").trim(); }).filter(function (a, i, l) { return a && l.indexOf(a) === i; }).slice(0, 8);
  const world = "Epic" + (apps.length ? " AND (" + apps.concat(/\brev(enue)? cycle\b/i.test(job.title || "") ? ["revenue cycle"] : []).map(function (a) { return '"' + a + '"'; }).join(" OR ") + ")" : "");
  const byTitle = titles.length ? { keywords: world, job_title: titles.map(function (t) { return { name: t, priority: "CAN_HAVE", preferences: "CURRENT" }; }) } : null;
  // The firms with the best consultants: everyone there who works in this app, whatever their title says.
  const firms = apps.length ? [{ q: "At the best firms: " + aScore.FIRM_NAMES.join(", "), body: { keywords: "(" + aScore.FIRM_NAMES.map(function (n) { return '"' + n + '"'; }).join(" OR ") + ") AND Epic AND (" + apps.slice(0, 3).map(function (a) { return '"' + a + '"'; }).join(" OR ") + ")" } }] : [];
  // People who told LinkedIn they're open to work answer fastest. Recruiter's own filter finds them; everyone it returns is marked.
  return (byTitle ? [{ q: "Your connections, by title", body: Object.assign({ network_distance: [1] }, byTitle) }, { q: "By title: " + titles.join(", "), body: byTitle },
    { q: "Open to work, by title", open: true, body: Object.assign({ spotlights: ["OPEN_TO_WORK"] }, byTitle) }] : [])
    .concat(firms)
    .concat((job.searches || []).slice(0, byTitle ? 4 : 6).map(function (q) { return { q: q, body: { keywords: q } }; }));
}
const publicUrl = function (p, full) {
  const x = full || {}, id = (p && p.public_identifier) || x.public_identifier;
  return (p && p.public_profile_url) || x.public_profile_url || (id ? "https://www.linkedin.com/in/" + encodeURIComponent(id) : null);
};
const DEGREE = { FIRST_DEGREE: 1, SECOND_DEGREE: 2, THIRD_DEGREE: 3, OUT_OF_NETWORK: 3, DISTANCE_1: 1, DISTANCE_2: 2, DISTANCE_3: 3 };

// Recruiter search is one road to LinkedIn, not the only one. When it fails (signed out, limit used up, Unipile error)
// the same searches go through regular LinkedIn search on Rachel's personal sign-in, and she is told which road was used.
// https://developer.unipile.com/v2.0/reference/performclassicpeoplesearch : keywords and connection degree only, pages by cursor.
const RECRUITER_RETRY_MS = 30 * 60 * 1000;
const recruiterSearch = { offUntil: 0, why: "" };
/**
 * One search call down whichever road works. o.recruiter(body, cursor) and o.classic(body, cursor) make the calls.
 * Any Recruiter failure closes that road for 30 minutes, for every job, so a broken search isn't hammered.
 * cursorVia: which road the cursor came from; a cursor from the other road is dropped (the search starts over there).
 * Returns { via: "recruiter" | "classic", data }. Throws only when the road it ended on fails.
 */
function searchRoad(o) {
  const st = o.state, now = o.now || Date.now;
  return async function (body, cursor, cursorVia) {
    if (now() >= st.offUntil) {
      try { return { via: "recruiter", data: await o.recruiter(body, cursorVia === "classic" ? null : cursor) }; }
      catch (e) { st.offUntil = now() + RECRUITER_RETRY_MS; st.why = o.explain ? o.explain(e) : String(e.message || e); }
    }
    return { via: "classic", data: await o.classic(classicBody(body), cursorVia === "classic" ? cursor : null) };
  };
}
/** One LinkedIn people search, shared by the job searches and the firm watch: Recruiter, or regular search when that is down. */
const liSearch = searchRoad({ state: recruiterSearch, explain: unipile.explain,
  recruiter: function (body, cursor) { return pacedSearch(function () { return uni("/" + ACC() + "/linkedin/recruiter/search/people?limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { method: "POST", body: JSON.stringify(body) }); }); },
  classic: function (body, cursor) { return pacedSearch(function () { return uni("/" + ACC() + "/linkedin/search/people" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""), { method: "POST", body: JSON.stringify(body) }); }); } });
/** A Recruiter search body, as regular LinkedIn search can take it: titles fold into the keywords. */
function classicBody(body) {
  const b = body || {}, titles = (b.job_title || []).map(function (t) { return t && t.name; }).filter(Boolean).slice(0, 4);
  const kw = [b.keywords, titles.length ? "(" + titles.map(function (t) { return '"' + String(t).replace(/"/g, "") + '"'; }).join(" OR ") + ")" : ""].filter(Boolean).join(" AND ");
  const out = { keywords: kw };
  if (Array.isArray(b.network_distance) && b.network_distance.length) out.network_distance = b.network_distance;
  return out;
}

/**
 * LinkedIn's "Open to work" flag, when Recruiter shows it (full profiles only; regular search never does).
 * Rachel, Dec 18 2026: "Can you indicate if any of the candidates are 'open to work' on LI?"
 */
function isOpen() {
  for (let i = 0; i < arguments.length; i++) { const p = arguments[i]; if (p && (p.is_open_to_work === true || p.is_recently_open_to_work === true)) return true; }
  return false;
}
const OPEN_FRESH_MS = 30 * 864e5; // an "open to work" seen longer ago than this is not repeated: they may have closed it

/** First and last name from LinkedIn itself. The AI's reading of them is only a backup. */
function personName(p, f) {
  const w = String((p && (p.display_name || p.name)) || [p && p.first_name, p && p.last_name].filter(Boolean).join(" ")).split(",")[0].trim().split(/\s+/).filter(Boolean);
  if (w.length > 1 && !/^linkedin member$/i.test(w.join(" "))) return { firstName: w[0], lastName: w.slice(1).join(" ") };
  return { firstName: (f && f.firstName) || w[0] || "", lastName: (f && f.lastName) || "" };
}
/** Where they've worked, newest first, from a search result or a full profile. */
function workHistory(p) {
  const year = function (v) { const m = String(v || "").match(/(19|20)\d{2}/); return m ? m[0] : ""; };
  return ((p && (p.work_experience || p.experience)) || []).map(function (e) {
    const end = e.ended_on || e.end;
    return { title: e.job_title || e.position || e.title || "", company: typeof e.company === "string" ? e.company : (e.company && e.company.name) || e.company_name || "", from: year(e.started_on || e.start), to: end ? year(end) : "now", contract: /contract|freelance/i.test(e.employment_type || "") };
  }).filter(function (e) { return e.title || e.company; }).sort(function (a, b) { return (b.to === "now" ? 9999 : +b.to || 0) - (a.to === "now" ? 9999 : +a.to || 0) || (+b.from || 0) - (+a.from || 0); }).slice(0, 6);
}
/** Recruiter search results marked "full" carry the whole work history, so opening the profile would add nothing. */
const isFull = function (p) { return !!p && p.visibility === "full" && Array.isArray(p.work_experience) && p.work_experience.length > 0; };
const MAX_THIN = 15;
/** On a list from a search result nobody had read yet. She reads them properly the next chance she gets. */
const isThin = function (c) { return c.reviewStatus === "pending" && !!c.aiRead && /^Not fully read yet/.test(c.aiRead.summary || ""); };
/** x: {p, score, why} from the blurb skim. A maybe at best: nobody has read the profile. */
function fromBlurb(x) {
  const p = x.p, roles = blurbs.currentRoles(p), full = String(p.display_name || p.name || [p.first_name, p.last_name].filter(Boolean).join(" ")).trim(), parts = full.split(/\s+/);
  if (x.score < 75 || parts.length < 2 || /linkedin member/i.test(full)) return null;
  const now = roles[0] || {};
  return { source: "linkedin", thin: true, liId: blurbs.id(p), firstName: p.first_name || parts[0], lastName: p.last_name || parts.slice(1).join(" "), title: now.title || p.headline || "", company: now.company || "", location: typeof p.location === "string" ? p.location : "",
    linkedinUrl: p.recruiter_profile_url || p.profile_url || null, publicLinkedinUrl: publicUrl(p), liDegree: DEGREE[p.network_distance] || null, project: p.hiring_project || null, currentRoles: roles, history: workHistory(p),
    score: Math.min(60, Math.round(x.score * 0.6)), band: "B", why: x.why, facts: { summary: "Not fully read yet, so check their LinkedIn first. " + (p.headline || x.why || ""), ask: ["Epic certified? In which applications?"] } };
}

/** The job's must-haves as the checker reads them, or "" when the job read found none. */
function mustHaveText(job) {
  const m = ((job && job.mustHave) || []).map(function (x) { return String(x || "").trim(); }).filter(Boolean).slice(0, 12);
  return m.length ? "THE JOB'S MUST-HAVES (from its description and the team's notes). Remove only someone whose facts clearly go against one; a must-have nobody could tell from a profile (start date, hours, tax status) is never a reason:\n" + m.map(function (x) { return "- " + x; }).join("\n") : "";
}
/** miss: Map(person -> why). Each one keeps their place on the list with the miss as their first concern, and can't look like an A. Returns how many. */
function flagMustHaves(people, miss) {
  let n = 0;
  people.forEach(function (c) {
    const why = miss.get(c); if (!why) return;
    n++;
    const f = c.facts || {};
    c.facts = Object.assign({}, f, { concerns: ["Job must-have: " + why].concat(f.concerns || f.redFlags || []) });
    c.score = Math.max(0, (c.score || 0) - 15); if (c.band === "A") c.band = "B";
  });
  return n;
}

/** The one line Rachel sees when a search finishes. LinkedIn trouble is said out loud, never hidden. */
function doneNote(r) {
  const a = r.people.filter(function (c) { return c.band === "A"; }).length;
  const li = (r.stats && r.stats.linkedin) || {};
  const ug = (r.stats && r.stats.pool && r.stats.pool.ungraded) || {};
  const n = (ug.read ? "Read " + ug.read + " more Bullhorn " + (ug.read === 1 ? "person" : "people") + " who had no grade. " : "") + (li.found ? "LinkedIn: " + li.found + " found, " + (li.skipped || 0) + " skipped from the blurb, " + ((li.read || 0) + (li.complete || 0)) + " profiles read" + (li.cached ? " (plus " + li.cached + " read before)" : "") + (li.left ? ", " + li.left + " more worth reading" : "") + ". " : "") + (li.remembered ? li.remembered + " from profiles read for other jobs. " : "") +
    (li.openToWork ? li.openToWork + " open to work. " : "") + (li.offNotes ? li.offNotes + " left out because of your notes. " : "") + (li.mustMiss ? li.mustMiss + " flagged against the job's must-haves. " : "") + "Kept " + r.people.length + " (" + a + " look like your A's). App: " + (r.job.app || "?") + ".";
  const road = li.via === "classic" ? "Recruiter search isn't working (" + (li.viaWhy || "no reason given") + "), so these came from regular LinkedIn search. " : "";
  if (!li.problem) return road + n;
  if (li.found && !li.read && !li.complete) return "No new profiles opened: " + li.problem + "." + (li.thin ? " Showing " + li.thin + " straight from the search results, not fully read." : "") + " " + n;
  return (li.read ? "LinkedIn stopped after " + li.read + " profiles: " : "LinkedIn search didn't work, so these are Bullhorn people only: ") + li.problem + ". " + n;
}

function flatten(p) {
  const out = [];
  const push = function (v) { if (v != null && String(v).trim()) out.push(String(v).trim()); };
  push(p.display_name || p.name || [p.first_name, p.last_name].filter(Boolean).join(" ")); push(p.headline); push(p.location); push(p.summary || p.about);
  (p.work_experience || p.experience || p.experiences || []).forEach(function (e) {
    push([e.position || e.job_title || e.title, typeof e.company === "string" ? e.company : (e.company && e.company.name) || e.company_name, [e.start || e.started_on, e.end || e.ended_on].filter(Boolean).join("-") || e.date_range, e.description].filter(Boolean).join(" | "));
  });
  (p.certifications || []).forEach(function (c) { push("Certification: " + [c.name, c.organization || c.authority].filter(Boolean).join(" - ")); });
  const t = out.join("\n");
  return t.length > 200 ? t : JSON.stringify(p).slice(0, 12000);
}

/** rows: {li_id, facts:{who,facts}, fetched_at}. The ones who fit the job, best first. */
function pickRemembered(rows, job, clients, onList) {
  const out = [];
  (rows || []).forEach(function (r) {
    const who = (r.facts && r.facts.who) || {}, f = Object.assign({}, (r.facts && r.facts.facts) || {});
    if (!f.forApp) f.forApp = "?"; // read before she noted which app it was read for: its build date can't be trusted for this job
    if (!who.firstName || !who.lastName) return;
    if (onList && onList.has(blurbs.nameKey((who.firstName || "") + " " + (who.lastName || "")))) return;
    if (!aScore.fitsJob(f.mainApp, job) && !(f.certifications || []).some(function (c) { return aScore.fitsJob(c, job); })) return;
    const roles = f.currentRoles && f.currentRoles.length ? f.currentRoles : [{ title: f.title, company: f.company }];
    const hit = clientMatch.clientConflict(roles, clients || [], f.currentType);
    if (hit && hit.strength === "match" && hit.how === "employee") return; // the client's employee; a consultant there is fine, an unclear one waits for Rachel
    if (roles.some(function (x) { return x && blurbs.OURS.test(x.company || ""); })) return;
    const sc = aScore.score(f, job);
    if (sc.out || sc.band === "C") return;
    if (sc.ask) f.ask = [sc.ask].concat(f.ask || []);
    const on = new Date(r.fetched_at);
    out.push({ source: "linkedin", liId: r.li_id, firstName: who.firstName, lastName: who.lastName, title: f.title || who.headline, company: f.company || "", location: who.location, linkedinUrl: who.linkedinUrl, publicLinkedinUrl: who.publicLinkedinUrl, liDegree: who.liDegree,
      currentRoles: f.currentRoles || [], score: sc.score, band: sc.band, why: sc.why + ". Profile read " + (on.getMonth() + 1) + "/" + on.getDate() + (Date.now() - on > STALE_MS ? "/" + on.getFullYear() + ", so check it's current" : ""), readAt: on.getTime(), facts: f,
      openToWork: !!who.openToWork && Date.now() - on < OPEN_FRESH_MS });
  });
  return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 15);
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
    const j = await jobBrief.load(db, jobId);
    if (!j) throw new Error("job " + jobId + " not found");
    const notesRead = j.notes ? j.notes.length : null;
    const r = await claude(JOB_SYS, jobText(j, mustHaves), 2000);
    const job = Object.assign({ id: j.id, title: j.title, client: j.client_name, type: j.type }, r.data, { notesRead: notesRead });
    // Kept so Rachel can see what Bella took from the job, and so every message and reply works from the same read.
    await jobBrief.save(db, j.id, { app: job.app || "", mustHave: job.mustHave || [], keyPoints: job.keyPoints || [], facts: job.facts || "", notesRead: notesRead, at: new Date().toISOString() })
      .catch(function (e) { console.error("[Sourcing] job read: " + e.message); });
    return job;
  }

  async function poolCandidates(job, clients) {
    // Our own A/B people whose main app matches, scored with what made Rachel's A's A's.
    const rows = await db.getAll(
      "SELECT c.id, c.first_name, c.last_name, c.occupation, c.company_name, c.date_available, gs.grade, gs.data FROM grade_study gs JOIN candidates c ON c.id = gs.candidate_id " +
      "WHERE (gs.grade IN ('A','B') OR COALESCE(gs.grade,'') = '') AND COALESCE(c.custom_text6,'') NOT IN ('C','D') AND gs.error IS NULL AND gs.data IS NOT NULL AND COALESCE(c.status,'') !~* $1", [dnc.NEVER_SQL]);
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
      if (sc.ask) f.ask = [sc.ask].concat(f.ask || []);
      out.push({ source: "bullhorn", candidateId: r.id, firstName: r.first_name, lastName: r.last_name, title: r.occupation, company: r.company_name || f.currentEmployer,
        score: sc.score, band: sc.band, why: sc.why, facts: f, availableMs: avail });
    }
    poolCandidates.stats = st;
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, POOL);
  }

  /**
   * Everyone else in Bullhorn certified in the job's app, not only the people with an A or B grade.
   * Their resume and our notes get the same read the graded people had, once, and it is kept for every later job.
   */
  async function readUngraded(job, tell) {
    const st = readUngraded.stats = { found: 0, read: 0, failed: 0 };
    if (!job.app || !process.env.ANTHROPIC_API_KEY) return st;
    const app = String(job.app).replace(/^(epic|resolute)\s+/i, "").trim();
    if (app.length < 2) return st;
    const like = "%" + app.replace(/[\\%_]/g, "\\$&") + "%";
    const rows = await db.getAll(
      "SELECT c.id, c.custom_text1, c.custom_text2 FROM candidates c LEFT JOIN grade_study gs ON gs.candidate_id = c.id " +
      "WHERE gs.candidate_id IS NULL AND COALESCE(c.custom_text6,'') NOT IN ('C','D') AND (c.custom_text1 ILIKE $1 OR c.custom_text2 ILIKE $1) AND COALESCE(c.status,'') !~* $2 " +
      "ORDER BY c.date_last_comment DESC NULLS LAST LIMIT 200", [like, dnc.NEVER_SQL]);
    const ids = rows.filter(function (r) { return ungradedFit(r, job); }).map(function (r) { return r.id; }).slice(0, MAX_UNGRADED);
    st.found = ids.length;
    if (!ids.length) return st;
    const people = await gradeStudy.loadPeople(db, ids);
    let k = 0;
    await Promise.all([0, 1, 2, 3].map(async function () {
      while (k < people.length) {
        const c = people[k++];
        try {
          const r = await gradeStudy.extract(c);
          await db.query("INSERT INTO grade_study (candidate_id, grade, data, has_resume, input_tokens, output_tokens, error) VALUES ($1,$2,$3,$4,$5,$6,NULL) ON CONFLICT (candidate_id) DO NOTHING",
            [c.id, c.grade || null, JSON.stringify(r.data), r.hasResume, r.usage.input_tokens || null, r.usage.output_tokens || null]);
          st.read++;
        } catch (e) { st.failed++; console.error("[Sourcing] Bullhorn read " + c.id + ": " + e.message); }
        if (tell) tell("Reading the rest of Bullhorn", st.read + st.failed, people.length);
      }
    }));
    return st;
  }

  const lookups = profileBudget.create(db);
  async function cachedProfile(id) {
    await peopleDb.ensure(db);
    const r = await db.getOne("SELECT data FROM li_profile_cache WHERE li_id = $1 AND fetched_at > NOW() - INTERVAL '60 days'", [id]);
    return r ? r.data : null;
  }

  /** What we learned about someone, kept for every later job (the person, not whether they fit this one). */
  async function remember(id, facts, p, full) {
    const x = Object.assign({}, full || {}, p || {});
    const nm = personName(x, facts), who = { firstName: nm.firstName, lastName: nm.lastName, headline: x.headline || x.title || "", location: facts.location || x.location || "", liDegree: DEGREE[x.network_distance] || null,
      linkedinUrl: x.recruiter_profile_url || x.profile_url || null, publicLinkedinUrl: publicUrl(p, full) };
    if (isOpen(p, full) || (linkedinCandidates.open && linkedinCandidates.open.has(String(id)))) who.openToWork = true;
    await db.query("UPDATE li_profile_cache SET facts=$2 WHERE li_id=$1", [id, JSON.stringify({ who: who, facts: facts })]);
  }
  /** People Bella has already read, for any job, who fit this one. Costs no LinkedIn reads. */
  async function rememberedCandidates(job, clients) {
    await cachedProfile("none"); // makes sure the table is there
    // Profiles opened before she kept notes: take the notes now, from the saved copy.
    const bare = await db.getAll("SELECT li_id, data FROM li_profile_cache WHERE facts IS NULL ORDER BY fetched_at DESC LIMIT 60");
    let k = 0;
    await Promise.all([0, 1, 2, 3].map(async function () {
      while (k < bare.length) { const r = bare[k++]; try { await remember(r.li_id, Object.assign((await claude(PERSON_SYS, "THE JOB'S APP: " + job.app + "\nPROFILE:\n" + flatten(r.data).slice(0, 9000), 3000)).data, { forApp: job.app }), null, r.data); } catch (e) { console.error("[Sourcing] notes: " + e.message); } }
    }));
    const rows = await db.getAll("SELECT li_id, facts, fetched_at FROM li_profile_cache WHERE facts IS NOT NULL");
    const onList = new Set((await db.getSourcingForJob(job.id).catch(function () { return []; })).map(function (c) { return blurbs.nameKey((c.firstName || "") + " " + (c.lastName || "")); }));
    const picked = pickRemembered(rows, job, clients, onList);
    // Someone who fits but was read a while ago: look at their profile again first, so an old job or title isn't passed on.
    const old = picked.filter(function (c) { return Date.now() - c.readAt > STALE_MS; }).slice(0, 10);
    for (const c of old) {
      try {
        const full = await paced(function () { return uni("/" + ACC() + "/users/" + encodeURIComponent(c.liId) + "?with_sections=linkedin_*"); });
        await lookups.spent("sourcing");
        await db.query("UPDATE li_profile_cache SET data=$2, fetched_at=NOW() WHERE li_id=$1", [c.liId, JSON.stringify(full)]);
        await remember(c.liId, Object.assign((await claude(PERSON_SYS, "THE JOB'S APP: " + job.app + "\nPROFILE:\n" + flatten(full).slice(0, 9000), 3000)).data, { forApp: job.app }), null, full);
      } catch (e) { if (e.rateLimited || e.sessionConflict || e.status === 401) break; }
    }
    if (!old.length) return picked;
    return pickRemembered(await db.getAll("SELECT li_id, facts, fetched_at FROM li_profile_cache WHERE facts IS NOT NULL"), job, clients, onList);
  }

  // Search wide, skim every blurb, open only the people who could fit.
  // again: a repeat look at a job. Only people not judged for it yet, going deeper into the results, at most MAX_AGAIN search calls.
  async function linkedinCandidates(job, clients, budget, tell, again) {
    const seen = new Set(); let hits = [];
    const st = linkedinCandidates.stats = { searches: [], found: 0, skipped: 0, skipWhy: {}, skipSample: [], worth: 0, complete: 0, read: 0, cached: 0, left: 0, failed: 0, out: {}, aiFail: 0, client: 0, problem: "" };
    let stop = false;
    const drops = linkedinCandidates.drops = new Map(); // who turned out not to fit, and why
    const say = function (text, d, t) { if (tell) tell(text, d, t); };
    const done = again ? await peopleDb.decidedFor(db, job.id).catch(function () { return new Set(); }) : new Set();
    const openIds = linkedinCandidates.open = new Set(); // who is open to work, by LinkedIn id
    const spotIds = new Set(); // who the open-to-work filter returned: counted only if the filter is shown to have worked
    let calls = 0; const pages = again ? MAX_AGAIN : 2;
    const searches = again ? searchPlan(job).slice(0, 2).reverse() : searchPlan(job); // everyone by title first, then her connections
    const classic = function () { return Date.now() < recruiterSearch.offUntil; };
    const ask = liSearch;
    for (let i = 0; i < searches.length && hits.length < MAX_HITS; i++) {
      const rec = { q: searches[i].q, hits: 0, fresh: 0 }; st.searches.push(rec);
      say("Searching LinkedIn", i + 1, searches.length);
      try {
        let cursor = null, road = null;
        if (searches[i].open && classic()) { rec.error = "Skipped: only Recruiter search can filter on open to work"; continue; }
        // Regular search gives short pages, so it gets one more of them.
        for (let page = 0; page < (classic() ? pages + 1 : pages) && hits.length < MAX_HITS && !(again && calls >= (i === 0 ? MAX_AGAIN - 1 : MAX_AGAIN)); page++) {
          calls++;
          const got = await ask(searches[i].body, cursor, road), j = got.data; road = got.via;
          if (road === "classic") { rec.via = st.via = "classic"; st.viaWhy = recruiterSearch.why; }
          const list = items(j); rec.hits += list.length;
          if (list[0] && !st.keys) st.keys = Object.keys(list[0]).slice(0, 30);
          if (page === 0 && j && j.total_count != null) rec.total = j.total_count;
          list.forEach(function (p) { const id = blurbs.id(p); if (!id) return; if (isOpen(p)) openIds.add(String(id)); if (searches[i].open && road === "recruiter") spotIds.add(String(id)); });
          for (const p of list) { const id = blurbs.id(p); if (id && !seen.has(id)) { seen.add(id); if (done.has(String(id))) { st.old = (st.old || 0) + 1; continue; } hits.push(p); rec.fresh++; } }
          cursor = j.next_cursor || j.cursor || (j.paging && (j.paging.next_cursor || j.paging.cursor)) || null;
          if (!cursor || !list.length) break;
        }
      } catch (e) { rec.error = e.message.slice(0, 300); st.lastError = unipile.explain(e); if (e.rateLimited || e.status === 401) break; }
    }
    // The open-to-work filter's results count only when LinkedIn's totals show it filtered (see firm-watch.filterWorked).
    const openRec = st.searches.find(function (r, i) { return searches[i] && searches[i].open; }), titleRec = st.searches.find(function (r) { return /^By title/.test(r.q); });
    st.openFilter = openRec ? { total: openRec.total == null ? null : openRec.total, plain: titleRec && titleRec.total != null ? titleRec.total : null } : null;
    if (st.openFilter) { st.openFilter.worked = firmWatchLib.filterWorked(st.openFilter.total, st.openFilter.plain); if (st.openFilter.worked) spotIds.forEach(function (id) { openIds.add(id); }); }
    hits = hits.slice(0, MAX_HITS); st.found = hits.length;
    await peopleDb.seen(db, hits, job.id).catch(function (e) { console.error("[People] " + e.message); }); // everyone, kept for good
    if (!hits.length && st.lastError) st.problem = st.lastError;

    const drop = function (p, why) { st.skipped++; st.skipWhy[why] = (st.skipWhy[why] || 0) + 1; };
    const onList = new Set((await db.getSourcingForJob(job.id).catch(function () { return []; })).filter(function (c) { return !isThin(c); }).map(function (c) { return blurbs.nameKey((c.firstName || "") + " " + (c.lastName || "")); }));
    const maybe = hits.filter(function (p) {
      const why = blurbs.rulesOut(p, { clients: clients, onList: onList, clientConflict: clientMatch.clientConflict });
      if (why) drop(p, why);
      return !why;
    });
    const t = await blurbs.triage(maybe, job, claude, function (d, n) { say("Skimming LinkedIn blurbs", d, n); });
    t.skipped.forEach(function (x) { drop(x.p, "not a fit from the blurb"); if (st.skipSample.length < 15) st.skipSample.push(String(x.p.headline || x.p.title || "").slice(0, 70) + " -> " + x.why); });
    st.unjudged = t.unjudged;
    // People already connected to Rachel answer more often: open them a little sooner.
    t.open.forEach(function (x) { if (DEGREE[x.p.network_distance] === 1) x.score += 10; });
    // So do people who are open to work.
    t.open.forEach(function (x) { if (openIds.has(String(blurbs.id(x.p)))) x.score += 10; });
    t.open.sort(function (a, b) { return b.score - a.score; });
    const queue = t.open.map(function (x) { return x.p; });
    st.worth = queue.length; st.topBlurbs = t.open.slice(0, 5).map(function (x) { return x.score + " " + x.why; });

    const out = [];
    let k = 0, finished = 0;
    // The last lookups of the day belong to sending: show the strongest search results, marked as not fully read.
    if (budget <= 0 && queue.length) { stop = true; st.problem = "the rest of today's LinkedIn profile lookups are kept for sending your messages"; }
    const goal = Math.min(budget, queue.length);
    const good = function () { return out.filter(function (c) { return c.band !== "C"; }).length; };
    await Promise.all([0, 1, 2, 3].map(async function () { while (k < queue.length && st.read < budget && !stop && good() < ENOUGH) { const p = queue[k++]; await one(p); finished++; say("Reading the best profiles", Math.min(finished, goal), goal); } }));
    st.left = Math.max(0, queue.length - k);
    // Judged now: everyone except those worth reading that she didn't get to. Those are first in line next time.
    const unread = new Set(queue.slice(k).map(function (p) { return blurbs.id(p); }));
    if (!stop) await peopleDb.decide(db, hits.map(function (p) { return blurbs.id(p); }).filter(function (i) { return !unread.has(i); }), job.id).catch(function (e) { console.error("[People] " + e.message); });
    // Out of profile reads for today: show the strongest search results anyway, marked as not fully read.
    if (stop) { const thin = t.open.slice(Math.max(0, k - 4)).filter(function (x) { const i = blurbs.id(x.p); return !out.some(function (c) { return c.liId === i; }); }).map(fromBlurb).filter(Boolean).slice(0, MAX_THIN); st.thin = thin.length; out.push.apply(out, thin); }
    out.forEach(function (c) { if (openIds.has(String(c.liId))) c.openToWork = true; });
    st.openToWork = out.filter(function (c) { return c.openToWork; }).length;
    return out;
    async function one(p) {
      const id = blurbs.id(p);
      let full = await cachedProfile(id).catch(function () { return null; });
      const fromSearch = !full && isFull(p);
      if (fromSearch) full = p;
      const fromCache = !!full && !fromSearch;
      // No full profile, no judgment: a search stub has no certifications, so it would read as "not certified".
      if (!full) try { full = await paced(function () { if (stop) throw new Error("stopped"); return uni("/" + ACC() + "/users/" + encodeURIComponent(id) + "?with_sections=linkedin_*"); }); }
      catch (e) {
        if (!stop && (e.rateLimited || e.sessionConflict || e.status === 401)) { stop = true; st.problem = unipile.explain(e); }
        st.failed++; return;
      }
      if (fromCache) st.cached++;
      else { if (fromSearch) st.complete++; else { st.read++; await lookups.spent("sourcing"); } await db.query("INSERT INTO li_profile_cache (li_id, data) VALUES ($1,$2) ON CONFLICT (li_id) DO UPDATE SET data=EXCLUDED.data, fetched_at=NOW()", [id, JSON.stringify(full)]).catch(function () {}); }
      if (isOpen(p, full)) openIds.add(String(id));
      const text = flatten(full || p).slice(0, 9000);
      const quick = rules.hardExclude({ profileText: text, headline: p.headline || p.title });
      // A search result may leave certifications off, so there a missing one is a question to ask, not a no.
      if (quick && !(fromSearch && /certification/.test(quick))) { drops.set(blurbs.nameKey(blurbs.name(p)), quick); st.out[quick] = (st.out[quick] || 0) + 1; return; }
      let f;
      try { f = (await claude(PERSON_SYS, "THE JOB'S APP: " + job.app + "\nPROFILE:\n" + text, 3000)).data; } catch (e) { st.aiFail++; return; }
      f.forApp = job.app; // which app "last hands-on build" is about
      await remember(id, f, p, full).catch(function () {});
      const noCert = fromSearch && !(f.certifications || []).length;
      const openNow = openIds.has(String(id)); // for this ranking only: the saved facts don't carry it, since it changes
      const sc = aScore.score(Object.assign({}, f, noCert ? { certifications: null } : {}, { openToWork: openNow }), job);
      if (sc.ask) f.ask = [sc.ask].concat(f.ask || []);
      if (noCert && !sc.out) { sc.score = Math.min(sc.score, 69); if (sc.band === "A") sc.band = "B"; sc.why += (sc.why ? ", " : "") + "no Epic certification shown, so ask"; f.ask = ["Are you Epic certified? In which applications?"].concat(f.ask || []); }
      if (sc.out) { drops.set(blurbs.nameKey(blurbs.name(p)), sc.out); st.out[sc.out] = (st.out[sc.out] || 0) + 1; return; }
      const employer = f.company || "";
      if (blurbs.OURS.test(employer)) { st.out["already works with us"] = (st.out["already works with us"] || 0) + 1; return; }
      // The client's own employee is off limits. A consultant on contract there is fine.
      const atClient = clients.some(function (c) { return c && employer && (employer.toLowerCase().indexOf(String(c).toLowerCase()) >= 0); });
      const asEmployee = atClient && (clientMatch.clientConflict(f.currentRoles && f.currentRoles.length ? f.currentRoles : [{ title: f.title, company: employer }], clients, f.currentType) || { how: "employee" }).how === "employee";
      if (asEmployee) { st.client++; return; } // "unclear" goes on the list locked, for Rachel to confirm
      const nm = personName(p, f);
      if (!nm.firstName || !nm.lastName) { st.out["no name shown"] = (st.out["no name shown"] || 0) + 1; return; }
      out.push({ source: "linkedin", liId: id, firstName: nm.firstName, lastName: nm.lastName, title: f.title || p.headline, company: employer, location: f.location || p.location,
        linkedinUrl: p.recruiter_profile_url || p.profile_url || (full && full.profile_url) || null, publicLinkedinUrl: publicUrl(p, full),
        liDegree: DEGREE[p.network_distance] || null, project: p.hiring_project || null, currentRoles: f.currentRoles || [], history: workHistory(full), score: sc.score, band: sc.band, why: sc.why, facts: f });
    }
  }

  async function build(jobId, mustHaves, repeat) {
    const clients = deps.getClients ? (await deps.getClients().catch(function () { return []; })).map(function (c) { return c.name || c; }) : [];
    step(jobId, "Reading the job");
    const said = roleNotes.asText(await roleNotes.forJob(db, jobId).catch(function () { return { notes: [], skips: [] }; })) || mustHaves || "";
    const job = await readJob(jobId, said);
    step(jobId, "Reading the rest of Bullhorn for " + (job.app || "this role"));
    await readUngraded(job, function (text, d, t) { step(jobId, text, d, t); }).catch(function (e) { console.error("[Sourcing] Bullhorn read: " + e.message); });
    step(jobId, "Checking Bullhorn for " + (job.app || "this role"));
    const pool = await poolCandidates(job, clients);
    step(jobId, "Looking back at profiles I've already read");
    const seenBefore = await rememberedCandidates(job, clients).catch(function (e) { console.error("[Sourcing] memory: " + e.message); return []; });
    step(jobId, "Searching LinkedIn Recruiter");
    const found = process.env.UNIPILE_API_KEY ? await linkedinCandidates(job, clients, Math.min(MAX_PROFILES, await lookups.left()), function (text, d, t) { step(jobId, text, d, t); }, repeat) : [];
    const known = new Set(seenBefore.map(function (c) { return c.liId; }));
    const fresh = found.filter(function (c) { return !c.thin || !known.has(c.liId); });
    const again = new Set(fresh.map(function (c) { return c.liId; }));
    const li = fresh.concat(seenBefore.filter(function (c) { return !again.has(c.liId); }));
    if (linkedinCandidates.stats) linkedinCandidates.stats.remembered = li.length - fresh.length;
    step(jobId, "Checking who the team already contacted");
    let all = pool.concat(li).sort(function (a, b) { return b.score - a.score; });
    // Overlap: on this job already / team already reached out (Bullhorn submissions + other jobs' outreach).
    if (db.matchBullhornPeople) await db.matchBullhornPeople(li, jobId).catch(function (e) { console.error("[Sourcing] Bullhorn match: " + e.message); });
    // Marked DNU (do not use) in Bullhorn, or sharing a name with someone who is: never suggested, for any job.
    // If the list can't be read the search fails rather than risk suggesting one.
    const bhIds = all.map(function (c) { return c.candidateId; }).filter(Boolean);
    const dnu = new Set(bhIds.length ? (await db.getAll("SELECT id FROM candidates WHERE id = ANY($1::int[]) AND status ~* $2", [bhIds, dnc.NEVER_SQL])).map(function (r) { return r.id; }) : []);
    const dnuNames = await dnc.names(db);
    all = all.filter(function (c) { return !dnu.has(c.candidateId) && !(c.source === "linkedin" && dnuNames.has(dnc.key(c.firstName, c.lastName))); });
    const taken = new Set(pool.map(function (c) { return c.candidateId; }));
    all = all.filter(function (c) { return c.source !== "linkedin" || !c.candidateId || !taken.has(c.candidateId); });
    const ctx = await db.getSourcingOverlapContext(jobId, all).catch(function () { return null; });
    all = all.map(function (c) {
      const o = ctx ? overlap.overlapFor({ overlapStatus: "clear", candidateId: c.candidateId, linkedinUrl: c.linkedinUrl, firstName: c.firstName, lastName: c.lastName, company: c.company }, ctx) : { status: "clear", reasons: [] };
      const pr = c.project;
      if (pr && pr.name) { if (o.status === "clear" || o.status === "unchecked") o.status = "team_touched"; o.reasons.push("In the Recruiter project " + pr.name + (pr.pipeline_stage ? " (" + String(pr.pipeline_stage).toLowerCase() + ")" : "")); }
      if (c.maybeBullhorn) o.reasons.push("Someone with this name is in Bullhorn. Check it's the same person.");
      return Object.assign(c, { overlap: o });
    }).filter(function (c) { return !overlap.blocked(c.overlap); });
    // Last look: nobody reaches Rachel who goes against something she already said.
    const off = await roleNotes.screen(all.slice(0, 60), job, said, claude);
    all = all.filter(function (c) { return !off.has(c); });
    if (linkedinCandidates.stats) linkedinCandidates.stats.offNotes = off.size;
    // Then everyone left is checked against the job's own must-haves (from its description and the team's notes).
    // A clear miss goes on the card for Rachel to see; it never hides someone, because the read of the job can be wrong.
    const flagged = flagMustHaves(all.slice(0, KEEP), await roleNotes.screen(all.slice(0, KEEP), job, mustHaveText(job), claude));
    all.sort(function (a, b) { return b.score - a.score; });
    if (linkedinCandidates.stats) linkedinCandidates.stats.mustMiss = flagged;
    return { job: job, people: all.slice(0, KEEP), considered: pool.length + li.length, stats: { pool: Object.assign({ ungraded: readUngraded.stats }, poolCandidates.stats), linkedin: linkedinCandidates.stats } };
  }

  function toRow(c) {
    const f = c.facts || {};
    return { firstName: c.firstName, lastName: c.lastName, source: c.source, title: c.title, company: c.company, location: c.location,
      linkedinUrl: c.linkedinUrl, publicLinkedinUrl: c.publicLinkedinUrl, candidateId: c.candidateId, currentRoles: c.currentRoles, liDegree: c.liDegree,
      overlapStatus: c.overlap.status, overlapDetail: (c.overlap.reasons || []).join(" "),
      certs: (f.certifications || []).join(", "),
      aiRead: { verdict: c.band === "A" ? "strong" : c.band === "B" ? "maybe" : "no", score: c.score, why: c.why, summary: f.summary || f.whyThisGrade || c.why,
        history: c.history || [], lastInApp: f.lastHandsOnBuild || null, concerns: f.concerns || f.redFlags || [], ask: f.ask || [], openToWork: !!c.openToWork, openStrong: !!c.openToWork && f.currentType === "health_system_fte" } };
  }

  async function runOne() {
    if (active.size >= MAX_JOBS || !db.ready || !(await enabled())) return;
    // Claim one queued job atomically so parallel workers never take the same one.
    const req = await db.getOne("UPDATE sourcing_requests SET status='running', started_at=NOW() WHERE id = (SELECT id FROM sourcing_requests WHERE status='queued' AND job_id > 0 AND NOT (job_id = ANY($1::int[])) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *", [Array.from(active)]);
    if (!req) return;
    active.add(req.job_id); busy = true;
    try {
      const again = req.requested_by === "again";
      // Covered or closed while it waited in line: stop here.
      if (again && !(await db.getOne("SELECT 1 FROM jobs j WHERE j.id=$1 AND " + require("./auto-start").OPEN, [req.job_id]))) { await db.query("UPDATE sourcing_requests SET status='cancelled', finished_at=NOW(), note='The job is covered or closed, so Bella stopped looking.' WHERE id=$1", [req.id]); return; }
      const r = await build(req.job_id, req.must_haves, again);
      // People listed earlier without a proper read: fill in their bio now, or take them off if they don't fit.
      const key = function (c) { return blurbs.nameKey((c.firstName || "") + " " + (c.lastName || "")); }, now = new Map(r.people.filter(function (c) { return !c.thin; }).map(function (c) { return [key(c), c]; })), drops = linkedinCandidates.drops || new Map();
      for (const old of (await db.getSourcingForJob(req.job_id)).filter(isThin)) {
        const c = now.get(key(old)), no = drops.get(key(old));
        if (c) { const row = toRow(c); await db.updateSourcingCandidate(old.id, { aiRead: row.aiRead, certs: row.certs, title: row.title, company: row.company, currentRoles: row.currentRoles }); }
        else if (no) await db.updateSourcingCandidate(old.id, { reviewStatus: "skipped", reviewNote: roleNotes.MINE + no });
      }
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
  // Rachel says what's wrong with a list: keep the note, take off the people it rules out now, search again.
  app.post("/api/sourcing/:jobId/feedback", async function (req, res) {
    try {
      const jobId = Number(req.params.jobId), text = String((req.body || {}).text || "").trim().slice(0, 1000);
      if (!jobId || !text) return res.status(400).json({ error: "Tell Bella what to change" });
      const r = await db.createSourcingRequest(jobId, text, deps.getUser ? deps.getUser(req) : null, true);
      const said = roleNotes.asText(await roleNotes.forJob(db, jobId));
      const rows = (await db.getSourcingForJob(jobId)).filter(function (c) { return c.reviewStatus === "pending" && c.msgStatus !== "sent"; });
      const j = await db.getOne("SELECT title FROM jobs WHERE id=$1", [jobId]);
      const off = await roleNotes.screen(rows, j || {}, said, claude);
      for (const e of off) await db.query("UPDATE sourcing_candidates SET review_status='skipped', review_note=$2, updated_at=NOW() WHERE id=$1 AND COALESCE(review_status,'pending')='pending'", [e[0].id, roleNotes.MINE + e[1]]);
      res.json({ request: r.request, removed: Array.from(off.keys()).map(function (c) { return c.id; }), checked: rows.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  // What Bella took from the job the last time she read it: must-haves, key points, how many of the team's notes she read.
  app.get("/api/sourcing/:jobId(\\d+)/read", async function (req, res) {
    try { await ensure(); const read = await jobBrief.saved(db, Number(req.params.jobId)), j = await jobBrief.load(db, Number(req.params.jobId)); res.json({ read: read, stale: !!(read && j && jobBrief.stale(read, j)) }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.delete("/api/sourcing-notes/:id", async function (req, res) {
    try { await db.query("UPDATE sourcing_requests SET must_haves='' WHERE id=$1 AND job_id > 0", [Number(req.params.id) || 0]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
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
        " COUNT(*) FILTER (WHERE sc.review_status='approved' AND sc.msg_status='approved' AND COALESCE(sc.overlap_status,'') NOT IN ('on_job','client'))::int AS ready," +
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
module.exports.searchPlan = searchPlan;
module.exports.pickRemembered = pickRemembered;
module.exports.fromBlurb = fromBlurb;
module.exports.workHistory = workHistory;
module.exports.isFull = isFull;
module.exports.personName = personName;
module.exports.doneNote = doneNote;
module.exports.ungradedFit = ungradedFit;
module.exports.jobText = jobText;
module.exports.classicBody = classicBody;
module.exports.searchRoad = searchRoad;
module.exports.recruiterSearch = recruiterSearch;
module.exports.liSearch = liSearch;
module.exports.mustHaveText = mustHaveText;
module.exports.flagMustHaves = flagMustHaves;
module.exports.isOpen = isOpen;
