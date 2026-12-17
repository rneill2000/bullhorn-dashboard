"use strict";
// "Send now": Rachel's approved first messages go out from her own LinkedIn, one at a time with a pause between.
// 1st-degree connections get a message from her personal LinkedIn; everyone else an InMail from her Recruiter seat.
//
// No LinkedIn link on someone already in Bullhorn (often the people who know us best)? "Email instead" writes the same
// approved words as an email. It waits on Today for Rachel's OK, Grok sends it from her Anura Outlook, and the row then
// counts as sent, by email (Rachel, Dec 17, 2026).
//
// Nothing is ever sent twice: a person is claimed (queued -> sending) before LinkedIn is called, and if we can't
// tell whether a message went out, it stops there and says so instead of trying again.
//
// LinkedIn counts profile lookups and sends separately. A connection needs a lookup first, an InMail doesn't: when
// lookups are used up for the day, connections wait and InMails keep going. A limit is checked again every 15
// minutes, because Rachel can raise it in Unipile.

const overlap = require("./sourcing-overlap");
const unipile = require("./unipile");
const dnc = require("./do-not-contact");

const SIGNATURE = "Rachel Neill\nCarex + Anura Connect";
const UNSURE = "This may have gone out. Check LinkedIn before sending it again.";

/** Their Recruiter id, from a Recruiter link or what a search saved. */
function recruiterId(c, saved) {
  const m = String(c.recruiterUrl || c.linkedinUrl || "").match(/\/talent\/profile\/((?:AEMA|ACoA)[\w-]+)/);
  return m ? m[1] : /^(AEMA|ACoA)/.test(saved || "") ? saved : null;
}
const slug = function (c) { const m = String(c.publicLinkedinUrl || c.linkedinUrl || "").match(/linkedin\.com\/in\/([^/?#]+)/i); return m ? decodeURIComponent(m[1]) : null; };

/** Why this person must not be messaged now, or null. */
function stopReason(c, o) {
  if (c.reviewStatus !== "approved") return "No longer approved.";
  if (overlap.blocked(o)) return o.status === "client" ? "Works at a current client." : "The team is already working them for this job.";
  if (o.clientFlag === "maybe") return "Could be a current client. Confirm first.";
  if (!String(c.msgDraft || "").trim() || /\{\s*first/i.test(c.msgDraft)) return "The message isn't finished.";
  return null;
}

/** What a failed call means: wait and go on later, say why, or admit we don't know. */
function outcome(e) {
  if (e && e.rateLimited) return { wait: Math.min(e.retryAfterSec ? e.retryAfterSec * 1000 : 60 * 60000, unipile.RECHECK_MS), why: unipile.explain(e) };
  if (e && e.sessionConflict) return { wait: 5 * 60000, why: unipile.explain(e) };
  if (e && e.status === 401) return { wait: 60 * 60000, why: unipile.explain(e) };
  if (e && e.status >= 400 && e.status < 500 && e.status !== 408) return { fail: /usage_limit|credit/i.test(e.message) ? "No InMail credits left." : "LinkedIn wouldn't send this one." };
  return { fail: UNSURE };
}

function register(app, deps) {
  const db = deps.db, client = deps.client, acc = deps.account;
  const pause = deps.pause || function () { return 20000 + Math.random() * 25000; };
  const now = deps.now || Date.now;
  let busy = false, nextAt = 0, waiting = null, ready = null, lookupsAt = 0, lookupsWhy = "";
  const ensure = function () { return ready || (ready = db.query("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS msg_chat_id TEXT, ADD COLUMN IF NOT EXISTS msg_channel TEXT").catch(function (e) { ready = null; throw e; })); };
  const set = function (id, from, to, note) { return db.query("UPDATE sourcing_candidates SET msg_status=$3, msg_note=$4, updated_at=NOW() WHERE id=$1 AND msg_status=$2", [id, from, to, note || ""]); };

  async function inJob(jobId) {
    const rows = await db.getSourcingForJob(jobId), ctx = await db.getSourcingOverlapContext(jobId, rows);
    return rows.map(function (c) { return { c: c, o: overlap.overlapFor(c, ctx) }; });
  }

  async function deliver(c) {
    const text = c.msgDraft;
    if (c.liDegree === 1) {
      const s = slug(c);
      if (!s) return { fail: "No LinkedIn link on file. Open their record to call or email." };
      let person;
      try { person = await client.call("/" + acc() + "/users/" + encodeURIComponent(s) + "?variant=linkedin_classic"); }
      catch (e) { const x = outcome(e); return x.wait ? Object.assign(x, { lookup: !!e.rateLimited }) : { fail: "Couldn't find them on LinkedIn." }; } // only a lookup: nothing was sent
      if (deps.lookups) await deps.lookups.spent("sending");
      if (!person || !person.id) return { fail: "Couldn't find them on LinkedIn." };
      return send("CLASSIC_PRIMARY", { users_ids: person.id, text: text });
    }
    const saved = c.publicLinkedinUrl ? await db.getOne("SELECT li_id FROM bella_people WHERE LOWER(RTRIM(url,'/')) = LOWER(RTRIM($1,'/')) LIMIT 1", [c.publicLinkedinUrl]).catch(function () { return null; }) : null;
    const id = recruiterId(c, saved && saved.li_id);
    if (!id) return { fail: "No LinkedIn link on file. Open their record to call or email." };
    return send("RECRUITER_PRIMARY", { users_ids: id, text: text, specifics: { linkedin: { recruiter: { subject: c.msgSubject || "Epic contract role", signature: SIGNATURE, visibility: "PUBLIC", intent: "HIRE_FOR_CLIENT", send_as: "INMAIL" } } } }, { takeSeat: true });
  }
  async function send(inbox, body, opts) {
    try { const r = await client.call("/" + acc() + "/inboxes/" + inbox + "/chats/send", { method: "POST", body: JSON.stringify(body) }, opts); return { chatId: (r && r.chat_id) || null }; }
    catch (e) { return outcome(e); }
  }

  /** One person who couldn't be reached on LinkedIn: the same words as an email, waiting for Rachel's OK. */
  async function emailInstead(jobId, id) {
    await ensure();
    const hit = (await inJob(jobId)).find(function (x) { return x.c.id === id; });
    if (!hit) return { error: "Not found." };
    const c = hit.c, stop = stopReason(c, hit.o);
    if (stop) return { error: stop };
    if (c.msgStatus === "failed" && /^Email to .* is waiting/i.test(c.msgNote || "")) return { error: "An email to them is already waiting for your OK on Today." };
    if (c.msgStatus !== "failed" || !/No LinkedIn link/i.test(c.msgNote || "")) return { error: "This one can still go by LinkedIn." };
    if (!c.candidateId) return { error: "They aren't in Bullhorn, so there's no email on file." };
    const b = await db.getOne("SELECT email, raw_json->>'massMailOptOut' AS no_email FROM candidates WHERE id = $1", [c.candidateId]);
    const to = b && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(String(b.email || "").trim()) ? String(b.email).trim() : "";
    if (!to) return { error: "No email on their Bullhorn record." };
    if (b.no_email === "true") return { error: "Their Bullhorn record says do not email." };
    const never = await dnc.check(db, { candidateId: c.candidateId, firstName: c.firstName, lastName: c.lastName }); // a failed check throws: nothing is queued
    if (never) return { error: (never.sure ? "Marked " + never.status + " in Bullhorn." : "Someone with this name is marked " + never.status + " in Bullhorn (#" + never.id + ").") + " Not emailed." };
    // One email at a time to one person: if another job's email to them is still on its way, say so instead of pretending to write a second.
    const open = await db.getOne("SELECT job_id, status FROM agent_tasks WHERE kind='email' AND LOWER(to_addr)=LOWER($1) AND status IN ('awaiting','pending','claimed') AND COALESCE(chat_id,'') <> $2 ORDER BY id DESC LIMIT 1", [to, "sourcing:" + c.id]).catch(function () { return null; });
    if (open) return { error: "They already have an email " + (open.status === "awaiting" ? "waiting for your OK on Today" : "on its way") + (open.job_id ? " about #" + open.job_id : "") + ". Send that one first." };
    const draft = String(c.msgDraft || "").trim(), signed = /rachel\s*(neill)?\s*$/i.test(draft.split("\n").slice(-3).join(" "));
    const taskId = await deps.agent().create({ kind: "email", name: [c.firstName, String(c.lastName || "").split(",")[0]].filter(Boolean).join(" "), chatId: "sourcing:" + c.id, jobId: jobId, to: to, subject: c.msgSubject || "Epic contract role", body: signed ? draft : draft + "\n\n" + SIGNATURE });
    await db.query("UPDATE sourcing_candidates SET msg_note=$2, updated_at=NOW() WHERE id=$1 AND msg_status='failed'", [c.id, "Email to " + to + " is waiting for your OK on Today."]);
    return { ok: true, taskId: taskId, to: to };
  }

  /** Send the next one, if it's time. */
  async function tick() {
    if (busy || !db.ready || now() < nextAt) return null;
    busy = true;
    try {
      await ensure();
      const next = await db.getOne("UPDATE sourcing_candidates SET msg_status='sending', updated_at=NOW() WHERE id = (SELECT id FROM sourcing_candidates WHERE msg_status='queued' AND NOT ($1::boolean AND COALESCE(li_degree,0) = 1) ORDER BY updated_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id, job_id", [now() < lookupsAt]);
      if (!next) { waiting = now() < lookupsAt ? { until: new Date(lookupsAt).toISOString(), why: lookupsWhy } : null; return null; }
      const hit = (await inJob(next.job_id)).find(function (x) { return x.c.id === next.id; });
      const stop = hit ? stopReason(hit.c, hit.o) : "Not found.";
      if (stop) { await set(next.id, "sending", "failed", stop); return "stopped"; }
      // Never reach out to a DNU. If Bullhorn's copy can't be read, wait and try again: a failed check never sends.
      let never;
      try { never = await dnc.check(db, { candidateId: hit.c.candidateId, firstName: hit.c.firstName, lastName: hit.c.lastName }); }
      catch (e) { console.error("[Send] DNU check: " + e.message); await set(next.id, "sending", "queued", ""); nextAt = now() + 60000; waiting = { until: new Date(nextAt).toISOString(), why: "couldn't check Bullhorn for DNU" }; return "waiting"; }
      if (never) { await set(next.id, "sending", "failed", (never.sure ? "Marked " + never.status + " in Bullhorn." : "Someone with this name is marked " + never.status + " in Bullhorn (#" + never.id + "). Check it isn't them.") + " Not sent."); return "stopped"; }
      const r = await deliver(hit.c);
      // Only the lookup is used up: this connection waits, the InMails behind them don't.
      if (r.wait && r.lookup) { lookupsAt = now() + r.wait; lookupsWhy = r.why + ". Your connections wait; InMails keep going"; await set(next.id, "sending", "queued", ""); nextAt = now() + pause(); return "waiting"; }
      if (r.wait) { nextAt = now() + r.wait; waiting = { until: new Date(nextAt).toISOString(), why: r.why }; await set(next.id, "sending", "queued", ""); return "waiting"; }
      if (r.fail) await set(next.id, "sending", "failed", r.fail);
      else await db.query("UPDATE sourcing_candidates SET msg_status='sent', msg_note='', msg_sent_at=NOW(), msg_chat_id=$2, stage=CASE WHEN stage='identified' THEN 'reached_out' ELSE stage END, updated_at=NOW() WHERE id=$1", [next.id, r.chatId]);
      waiting = null; nextAt = now() + pause();
      return r.fail ? "failed" : "sent";
    } finally { busy = false; }
  }

  if (app) {
    const mine = function (req, res) { const u = deps.getUser && deps.getUser(req); if (u && /^rachel neill$/i.test(String(u.name || "").trim())) return true; res.status(403).json({ error: "These go out from Rachel's LinkedIn, so only Rachel can send them." }); return false; };
    app.post("/api/sourcing/:jobId/send", async function (req, res) {
      if (!mine(req, res)) return;
      try {
        await ensure();
        const ids = req.body && Array.isArray(req.body.ids) ? req.body.ids.map(Number) : null; // only the ones she had on screen
        if (!ids) return res.status(400).json({ error: "Open the messages and read them first." });
        const jobId = Number(req.params.jobId), list = (await inJob(jobId)).filter(function (x) { return ids.indexOf(x.c.id) >= 0 && x.c.msgStatus === "approved" && !stopReason(x.c, x.o); });
        const r = list.length ? await db.query("UPDATE sourcing_candidates SET msg_status='queued', msg_note='', updated_at=NOW() WHERE id = ANY($1::int[]) AND msg_status='approved' AND review_status='approved'", [list.map(function (x) { return x.c.id; })]) : { rowCount: 0 };
        res.json({ queued: r.rowCount }); tick().catch(function (e) { console.error("[Send] " + e.message); });
      } catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.post("/api/sourcing/:jobId/email-instead", async function (req, res) {
      if (!mine(req, res)) return;
      try { const r = await emailInstead(Number(req.params.jobId), Number(req.body && req.body.id)); res.status(r.error ? 409 : 200).json(r); }
      catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.post("/api/sourcing/:jobId/send/stop", async function (req, res) {
      try { const r = await db.query("UPDATE sourcing_candidates SET msg_status='approved', updated_at=NOW() WHERE job_id=$1 AND msg_status='queued'", [Number(req.params.jobId)]); res.json({ stopped: r.rowCount }); } catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.get("/api/sourcing/:jobId/sending", async function (req, res) {
      try { res.json({ waiting: waiting || (now() < lookupsAt ? { until: new Date(lookupsAt).toISOString(), why: lookupsWhy } : null), people: await db.getAll("SELECT id, msg_status, msg_note, msg_sent_at FROM sourcing_candidates WHERE job_id=$1 AND msg_status IN ('queued','sending','failed','sent')", [Number(req.params.jobId)]) }); } catch (e) { res.status(500).json({ error: e.message }); }
    });
  }
  if (!deps.noTimer) {
    // A restart mid-send: we can't know if that one went out.
    setTimeout(function () { if (db.ready) db.query("UPDATE sourcing_candidates SET msg_status='failed', msg_note=$1 WHERE msg_status='sending' AND updated_at < NOW() - INTERVAL '3 minutes'", [UNSURE]).catch(function () {}); }, 200000).unref();
    setInterval(function () { tick().catch(function (e) { console.error("[Send] " + e.message); }); }, 5000).unref();
  }
  return { tick: tick, emailInstead: emailInstead };
}

module.exports = { register: register, outcome: outcome, recruiterId: recruiterId, slug: slug, stopReason: stopReason, UNSURE: UNSURE };
