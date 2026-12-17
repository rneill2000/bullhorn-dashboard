"use strict";
// One way to call Unipile, shared by sourcing and the reply bot.
//
// Unipile keeps a separate counter per route and account (default 10 a minute, 100 a day), and LinkedIn
// allows one Recruiter session per seat. So:
//   - a 409 session_conflict signs out the OTHER Recruiter sessions and retries once (only when opts.takeSeat).
//     https://developer.unipile.com/v2.0/reference/signoutotherrecruitersessions
//   - a 429 throws an error with .rateLimited and .retryAfterSec, so callers stop instead of hammering.
//   - reads can be answered from a copy up to an hour old. opts.maxAge (seconds) says how old is OK; 0 means ask LinkedIn now.
//     https://developer.unipile.com/v2.0/docs/caching
//   - profile reads go through pacer(), under the per-minute limit and at uneven gaps.

const SEAT_COOLDOWN_MS = 5 * 60 * 1000; // never fight a person over the seat in a loop

// Looking someone up (/users/...) is one counter for the whole account: searches reading profiles, and the lookup a
// message to a 1st-degree connection needs. On Dec 17, 2026 searches used all of it overnight and nine approved messages
// for an urgent job sat for 12 hours. So searches (opts.low) stop early and leave the rest of the day's lookups for sending.
const LOOKUPS_A_DAY = Number(process.env.LI_LOOKUPS_DAY) || 100, KEPT_FOR_SENDING = Number(process.env.LI_LOOKUPS_KEPT) || 30;
const isLookup = function (path) { return /^\/[^/]+\/users\//.test(path.split("?")[0]); };
const dayOf = function (t) { return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }); };
let lookups = { day: "", n: 0 };
function lookupsToday(t) { const d = dayOf(t); if (lookups.day !== d) lookups = { day: d, n: 0 }; return lookups; }
function saving() { const e = new Error("Saving the rest of today's LinkedIn lookups for sending messages"); e.rateLimited = true; e.saving = true; return e; }

// Rachel's login has two Recruiter accounts: hers (Carex) and the team's (Anura). Only one is active at a time, for every
// call at once. So while the team check is in the team's account, everything else waits; and if we can't get back, nothing
// touches Recruiter until we do. A message must never go out from the wrong account.
let visit = null, inFlight = 0, stranded = false, guard = null, idle = [];
const isSend = function (path) { return /\/(chats|messages)\/send$/.test(path.split("?")[0]); };
// A reply's address doesn't say which inbox it's in, so any send that isn't clearly the personal inbox counts.
const isRecruiter = function (path) { return /\/linkedin\/recruiter\/|\/inboxes\/RECRUITER|variant=linkedin_recruiter/i.test(path) || (isSend(path) && !/\/inboxes\/CLASSIC/.test(path)); };
function wrongAccount() { const e = new Error("Recruiter is on the team's account for a moment"); e.sessionConflict = true; e.wrongAccount = true; return e; }
/** Run fn(pass) alone: calls in progress finish first, new ones wait until it's done. Only calls carrying the pass go through. */
async function alone(fn) {
  while (visit) await visit.done;
  const pass = {}; let end; visit = { pass: pass, done: new Promise(function (r) { end = r; }) };
  try { if (inFlight) await new Promise(function (r) { idle.push(r); }); return await fn(pass); }
  finally { visit = null; end(); }
}

function create(o) {
  const doFetch = o.fetch || function (u, i) { return fetch(u, i); };
  const base = o.base, account = o.account, key = o.key;
  const now = o.now || Date.now;
  let lastTake = null;

  async function raw(path, init, maxAge, binary) {
    const age = maxAge === undefined ? {} : { "cache-control": maxAge > 0 ? "max-age=" + maxAge : "no-cache" };
    const r = await doFetch(base() + path, Object.assign({}, init, {
      headers: Object.assign({ "X-API-KEY": key(), Authorization: "Bearer " + key(), accept: "application/json", "content-type": "application/json" }, age, (init && init.headers) || {}),
    }));
    if (binary && r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (!/json/i.test((r.headers && r.headers.get && r.headers.get("content-type")) || "")) return buf;
      const j = JSON.parse(buf.toString("utf8")); // some files come wrapped
      return j.content ? Buffer.from(j.content, "base64") : null;
    }
    const text = await r.text();
    if (r.ok) { try { return text ? JSON.parse(text) : {}; } catch (e) { return { raw: text }; } }
    const err = new Error("Unipile " + path.split("?")[0].replace(/acc_[\w]+/, "acc") + " " + r.status + " " + text.slice(0, 200));
    err.status = r.status;
    err.rateLimited = r.status === 429;
    err.sessionConflict = r.status === 409 && /session_conflict/.test(text);
    const after = err.rateLimited && r.headers && r.headers.get ? Number(r.headers.get("retry-after")) : NaN;
    if (after > 0) err.retryAfterSec = after;
    throw err;
  }

  async function call(path, init, opts) {
    const pass = opts && opts.pass;
    while (visit && visit.pass !== pass) await visit.done;
    if (stranded && !pass && isRecruiter(path)) throw wrongAccount();
    const look = isLookup(path) && !(init && init.method && init.method !== "GET") ? lookupsToday(now()) : null;
    if (look && opts && opts.low && look.n >= LOOKUPS_A_DAY - KEPT_FOR_SENDING) throw saving();
    inFlight += pass ? 0 : 1;
    try {
      if (!pass && guard && isRecruiter(path) && isSend(path) && await guard()) throw wrongAccount();
      if (look) look.n++;
      return await attempt(path, init, opts);
    } catch (e) { if (look && e.rateLimited) look.n = Math.max(look.n, LOOKUPS_A_DAY); throw e; } // LinkedIn says we're out: believe it for the rest of the day
     finally { if (!pass && --inFlight === 0) idle.splice(0).forEach(function (r) { r(); }); }
  }
  async function attempt(path, init, opts) {
    try { return await raw(path, init, opts && opts.maxAge, opts && opts.binary); }
    catch (e) {
      if (!e.sessionConflict || !(opts && opts.takeSeat)) throw e;
      if (lastTake !== null && now() - lastTake < SEAT_COOLDOWN_MS) throw e;
      lastTake = now();
      await raw("/" + account() + "/linkedin/recruiter/sessions/sign-out-others", { method: "POST" });
      return raw(path, init, opts && opts.maxAge, opts && opts.binary);
    }
  }
  return { call: call };
}

/** Runs jobs one at a time with at least minMs (plus up to jitterMs) between starts. */
function pacer(minMs, jitterMs, sleep) {
  sleep = sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  let chain = Promise.resolve(), first = true;
  return function (fn) {
    const run = chain.then(async function () {
      if (!first) await sleep(minMs + Math.random() * (jitterMs || 0));
      first = false;
    }).then(fn);
    chain = run.catch(function () {});
    return run;
  };
}

/** What went wrong, in words Rachel can act on. */
function explain(e) {
  if (!e) return "";
  if (e.wrongAccount) return "checking the team's Recruiter first";
  if (e.sessionConflict) return "your Recruiter seat is open somewhere else";
  if (e.saving) return "the rest of today's LinkedIn profile reads are kept for sending messages";
  if (e.rateLimited) return "today's LinkedIn request limit is used up" + (e.retryAfterSec ? "; try again in about " + Math.max(1, Math.round(e.retryAfterSec / 3600)) + " hr" : "");
  if (e.status === 401) return "LinkedIn is disconnected in Unipile";
  return String(e.message || e).slice(0, 120);
}

module.exports = { lookups: function (t) { const l = lookupsToday(t || Date.now()); return { used: l.n, aDay: LOOKUPS_A_DAY, kept: KEPT_FOR_SENDING }; }, resetLookups: function () { lookups = { day: "", n: 0 }; }, alone: alone, strand: function (on) { stranded = !!on; }, guardSends: function (fn) { guard = fn; }, create: create, pacer: pacer, explain: explain };
