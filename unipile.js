"use strict";
// One way to call Unipile, shared by sourcing and the reply bot.
//
// Unipile keeps a separate counter per route and account (default 10 a minute, 100 a day), and LinkedIn
// allows one Recruiter session per seat. So:
//   - a 409 session_conflict signs out the OTHER Recruiter sessions and retries once (only when opts.takeSeat).
//     https://developer.unipile.com/v2.0/reference/signoutotherrecruitersessions
//   - a 429 throws an error with .rateLimited and .retryAfterSec, so callers stop instead of hammering.
//   - profile reads go through pacer(), under the per-minute limit and at uneven gaps.

const SEAT_COOLDOWN_MS = 5 * 60 * 1000; // never fight a person over the seat in a loop

function create(o) {
  const doFetch = o.fetch || function (u, i) { return fetch(u, i); };
  const base = o.base, account = o.account, key = o.key;
  const now = o.now || Date.now;
  let lastTake = null;

  async function raw(path, init) {
    const r = await doFetch(base() + path, Object.assign({}, init, {
      headers: Object.assign({ "X-API-KEY": key(), Authorization: "Bearer " + key(), accept: "application/json", "content-type": "application/json" }, (init && init.headers) || {}),
    }));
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
    try { return await raw(path, init); }
    catch (e) {
      if (!e.sessionConflict || !(opts && opts.takeSeat)) throw e;
      if (lastTake !== null && now() - lastTake < SEAT_COOLDOWN_MS) throw e;
      lastTake = now();
      await raw("/" + account() + "/linkedin/recruiter/sessions/sign-out-others", { method: "POST" });
      return raw(path, init);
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
  if (e.sessionConflict) return "your Recruiter seat is open somewhere else";
  if (e.rateLimited) return "today's LinkedIn request limit is used up" + (e.retryAfterSec ? "; try again in about " + Math.max(1, Math.round(e.retryAfterSec / 3600)) + " hr" : "");
  if (e.status === 401) return "LinkedIn is disconnected in Unipile";
  return String(e.message || e).slice(0, 120);
}

module.exports = { create: create, pacer: pacer, explain: explain };
