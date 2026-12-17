"use strict";
// LinkedIn allows about 100 profile lookups a day for the account, and two things spend them: sourcing (opening
// profiles to judge people) and sending (a connection is looked up before she's messaged). Sourcing used to take
// them all, so approved messages sat in the queue. Now every lookup is written down, and sourcing stops while there
// are still some left for sending.
//
// LINKEDIN_PROFILES_PER_DAY: what Unipile is set to allow (Configuration > Rate limits). Raise both together.

const KEEP_FOR_SENDING = 25;
const perDay = function () { return Number(process.env.LINKEDIN_PROFILES_PER_DAY) || 100; };

/** How many profiles sourcing may still open, given how many lookups the last 24 hours used. */
function forSourcing(used, allowed) { return Math.max(0, (allowed || perDay()) - KEEP_FOR_SENDING - (used || 0)); }

function create(db) {
  let ready = null;
  const ensure = function () { return ready || (ready = db.query("CREATE TABLE IF NOT EXISTS li_lookups (id SERIAL PRIMARY KEY, who TEXT, at TIMESTAMPTZ NOT NULL DEFAULT NOW())").catch(function (e) { ready = null; throw e; })); };
  return {
    /** One lookup went to LinkedIn. Never stops the work it's part of. */
    spent: async function (who) { try { await ensure(); await db.query("INSERT INTO li_lookups (who) VALUES ($1)", [who || null]); } catch (e) { console.error("[Lookups] " + e.message); } },
    /** If we can't count, sourcing carries on as before. */
    left: async function () {
      try { await ensure(); const r = await db.getOne("SELECT COUNT(*)::int AS n FROM li_lookups WHERE at > NOW() - INTERVAL '24 hours'"); return forSourcing(r ? r.n : 0); }
      catch (e) { console.error("[Lookups] " + e.message); return Infinity; }
    },
  };
}

module.exports = { create: create, forSourcing: forSourcing, KEEP_FOR_SENDING: KEEP_FOR_SENDING };
