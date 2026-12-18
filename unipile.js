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
//   - each kind of call has its own counter, so one being used up says nothing about the others. After a 429 that kind
//     of call is held here, without asking Unipile, and tried again every 15 minutes: the limit is a setting in Unipile
//     (Configuration > Rate limits) and Rachel may have raised it since.

const SEAT_COOLDOWN_MS = 5 * 60 * 1000; // never fight a person over the seat in a loop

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

const RECHECK_MS = 15 * 60 * 1000;
const held = new Map(); // kind of call -> { until, tryAt }
const KINDS = [
  [/^POST chats\/:id\/messages\/send$/, "sending replies"], [/^POST inboxes\/:id\/chats\/send$/, "sending new messages"],
  [/^GET chats\/:id\/messages/, "reading conversations"], [/^GET chats\/:id/, "opening conversations"], [/^GET inboxes/, "checking the inboxes"],
  [/^GET (users|linkedin\/recruiter\/profiles)\/:id$/, "profile lookups"], [/search/, "searches"],
];
/** Which counter a call falls under: the method and the path with the ids taken out. */
function routeOf(path, method) {
  const parts = String(path).split("?")[0].split("/").filter(Boolean);
  if (/^acc_/.test(parts[0] || "")) parts.shift();
  const out = parts.map(function (x, i) { const before = parts[i - 1]; return x !== "send" && /^(users|chats|inboxes|profiles|attachments|messages)$/.test(before) ? ":id" : x; });
  return String(method || "GET").toUpperCase() + " " + out.join("/");
}
function kindOf(route) { const k = KINDS.find(function (x) { return x[0].test(route); }); return k ? k[1] : "some LinkedIn requests"; }
/** What's held right now, in plain words, for the dashboard. */
function limits(at) {
  at = at == null ? Date.now() : at;
  const by = {};
  held.forEach(function (h, route) { if (h.until > at) by[kindOf(route)] = Math.max(by[kindOf(route)] || 0, h.until); });
  return Object.keys(by).map(function (k) { return { what: k, until: new Date(by[k]).toISOString() }; });
}
function limitsText(at) {
  at = at == null ? Date.now() : at;
  return limits(at).map(function (l) {
    return "LinkedIn's daily limit for " + l.what + " is used up until about " + new Date(l.until).toLocaleString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " Central";
  }).join(". ");
}

function create(o) {
  const doFetch = o.fetch || function (u, i) { return fetch(u, i); };
  const base = o.base, account = o.account, key = o.key;
  const now = o.now || Date.now;
  let lastTake = null;

  async function raw(path, init, maxAge, binary) {
    const route = routeOf(path, init && init.method), h = held.get(route);
    if (h && now() < h.until && now() < h.tryAt) { // still used up, as far as we know: don't ask again yet
      const e = new Error("Unipile " + route + " 429 held"); e.status = 429; e.rateLimited = true; e.held = true; e.kind = kindOf(route);
      e.retryAfterSec = Math.ceil((h.until - now()) / 1000); throw e;
    }
    const age = maxAge === undefined ? {} : { "cache-control": maxAge > 0 ? "max-age=" + maxAge : "no-cache" };
    const r = await doFetch(base() + path, Object.assign({}, init, {
      headers: Object.assign({ "X-API-KEY": key(), Authorization: "Bearer " + key(), accept: "application/json", "content-type": "application/json" }, age, (init && init.headers) || {}),
    }));
    if (r.status !== 429) held.delete(route);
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
    if (err.rateLimited) { err.kind = kindOf(route); held.set(route, { until: now() + (after > 0 ? after * 1000 : 3600000), tryAt: now() + RECHECK_MS }); }
    throw err;
  }

  async function call(path, init, opts) {
    const pass = opts && opts.pass;
    while (visit && visit.pass !== pass) await visit.done;
    if (stranded && !pass && isRecruiter(path)) throw wrongAccount();
    inFlight += pass ? 0 : 1;
    try {
      if (!pass && guard && isRecruiter(path) && isSend(path) && await guard()) throw wrongAccount();
      return await attempt(path, init, opts);
    } finally { if (!pass && --inFlight === 0) idle.splice(0).forEach(function (r) { r(); }); }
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
  if (e.rateLimited) return "today's LinkedIn " + (e.kind ? "limit for " + e.kind : "request limit") + " is used up" + (e.retryAfterSec ? "; try again in about " + Math.max(1, Math.round(e.retryAfterSec / 3600)) + " hr" : "");
  if (e.status === 401) return "LinkedIn is disconnected in Unipile";
  // A dead Recruiter sign-in showed up as a bare "500 internal error" for a day (Dec 17 2026). Say where to look.
  if (e.status >= 500) return "Unipile returned an error (" + e.status + "). If it keeps happening, check that LinkedIn and Recruiter both show Operational on Unipile's Accounts page";
  return String(e.message || e).slice(0, 120);
}

module.exports = { alone: alone, strand: function (on) { stranded = !!on; }, guardSends: function (fn) { guard = fn; }, create: create, pacer: pacer, explain: explain, routeOf: routeOf, limits: limits, limitsText: limitsText, RECHECK_MS: RECHECK_MS, forget: function () { held.clear(); } };
