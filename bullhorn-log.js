"use strict";
// Every LinkedIn message Bella handles goes into Bullhorn, both directions, with a record for everyone messaged.
// "Our database is our lifeblood" (Rachel, Dec 16, 2026): create a record by default, with cell and email when we have them.
//
//   1. Someone messaged from a job list gets a record if they don't have one. Bullhorn itself is searched first.
//      Same name but we can't tell if it's them: nothing is written; Rachel is asked once.
//   2. The first message is a note on them and the job. What's said after is logged in batches once it goes quiet.
//   3. Email and cell they give us fill in blanks. Nothing already in Bullhorn is ever overwritten.
//   4. When they say when they're free ("not until March"), that date goes on their record with a note in their words.
// A write is claimed before it's made. If we can't tell whether a note went in, it is never written again.

const overlap = require("./sourcing-overlap");
const who = require("./reply-desk/who");
const avail = require("./availability");

const RACHEL = 12, AUTOMATION = 7, SOURCE = "LinkedIn", QUIET = "10 minutes";
const slug = function (u) { const m = String(u || "").match(/linkedin\.com\/in\/([^/?#\s]+)/i); return m ? m[1].toLowerCase() : ""; };
const esc = function (s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
const squash = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 80); };
const day = function (v) { return new Date(v).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }); };
const stamp = function (v) { return v ? new Date(v).toLocaleString("en-US", { timeZone: "America/Chicago", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; };
const parse = function (v) { try { return typeof v === "string" ? JSON.parse(v) : v || {}; } catch (e) { return {}; } };
const STATES = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY" };
/** "Denver, Colorado, United States" -> {city, state}. "Greater Chicago Area" gives nothing rather than a guess. */
function place(loc) {
  const p = String(loc || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean), st = p.length > 1 && (STATES[p[1].toLowerCase()] || (/^[A-Z]{2}$/.test(p[1]) && p[1]));
  return st ? { city: p[0].slice(0, 40), state: st } : {};
}
/** A name as Bullhorn should hold it: no credentials. */
function cleanLast(s) { const keep = overlap.surname(s), raw = String(s || "").split(/[,(|]/)[0].trim(); return raw.slice(0, keep.length) || raw; }

/** The new record, in the fields the team uses: LinkedIn link in companyURL, city and state in customText8 and 9. */
function record(p) {
  const ai = parse(p.ai_read), at = place(p.location), first = String(p.first_name || "").trim(), last = cleanLast(p.last_name), t = String(p.title || "");
  const jobs = (ai.history || []).map(function (j) { return [j.from && j.from + (j.to && j.to !== j.from ? "–" + j.to : ""), [j.title, j.company].filter(Boolean).join(", ")].filter(Boolean).join(": "); });
  const about = [String(ai.summary || "").replace(/^Not fully read yet, so check their LinkedIn first\. */, ""), p.certs && "Epic certifications: " + p.certs, jobs.length && "Work history:\n" + jobs.join("\n"), p.about, "From LinkedIn, " + day(Date.now()) + "."].filter(Boolean).join("\n\n");
  const r = { firstName: first.slice(0, 50), lastName: last.slice(0, 50), name: (first + " " + last).slice(0, 100), status: "Not Screened", source: SOURCE, owner: { id: RACHEL }, description: esc(about).replace(/\n/g, "<br>") };
  if (t) r.occupation = t.slice(0, 50);
  if (p.company) r.companyName = String(p.company).slice(0, 100);
  if (slug(p.url)) r.companyURL = "https://www.linkedin.com/in/" + slug(p.url);
  if (at.state) { r.customText8 = at.city; r.customText9 = at.state; r.address = { city: at.city, state: at.state }; }
  const role = [/analyst/i.test(t) && "Analyst", /(project|program) manager|\bPM\b|\bPMO\b/i.test(t) && "PM"].filter(Boolean);
  if (role.length) r.customText3 = role;
  if (p.email) r.email = p.email;
  if (p.phone) { r.phone = p.phone; r.mobile = p.phone; }
  return r;
}
/** Who they are in Bullhorn: {id}, {contact}, {ask:[...]} or {} when they're new. rows come live from Bullhorn. */
function settle(p, people, contacts) {
  const me = { firstName: p.first_name, lastName: p.last_name, company: p.company, publicLinkedinUrl: p.url };
  const rows = people.map(function (r) { return { id: r.id, firstName: r.firstName, lastName: r.lastName, company: r.companyName, links: [slug(r.companyURL)].filter(Boolean), email: r.email, occupation: r.occupation }; });
  const mail = p.email && rows.find(function (r) { return String(r.email || "").toLowerCase() === p.email.toLowerCase(); });
  if (mail) return { id: mail.id };
  const m = overlap.bullhornMatch(me, rows);
  if (m.id) return { id: m.id };
  // Someone else's LinkedIn on the record means it isn't them.
  const open = m.maybe ? rows.filter(function (r) { return overlap.bullhornMatch(me, [r]).maybe && !(r.links.length && slug(p.url)); }) : [];
  if (open.length) return { ask: open.slice(0, 5).map(function (r) { return { id: r.id, name: r.firstName + " " + r.lastName, title: r.occupation || "", company: r.company || "" }; }) };
  const c = contacts.map(function (x) { return { id: x.id, firstName: x.firstName, lastName: x.lastName, company: x.clientCorporation && x.clientCorporation.name, links: [] }; });
  const cm = p.company ? overlap.bullhornMatch(me, c) : {};
  return cm.id ? { contact: cm.id } : {};
}
const contactOf = function (texts) {
  const t = texts.join("\n"), e = t.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i), p = t.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/);
  return { email: e ? e[0] : "", phone: p ? p[0].trim() : "" };
};
/** Refused outright = safe to try again. Anything else (timeout, dropped line) may have gone in. */
const refused = function (e) { return /error \(4\d\d\)/.test(String(e && e.message)); };

/** "Jessica S." at /in/jessicasinke81 is Jessica Sinke: LinkedIn hides the name but not the address. */
function shown(p) {
  const first = squash(p.first_name).split(" ")[0], ln = String(p.last_name || "").replace(/[^a-z]/gi, ""), s = slug(p.url).replace(/-[0-9a-f]*\d[0-9a-f]*$/, "").replace(/\d+$/, "").replace(/-/g, "");
  if (ln.length !== 1 || s.indexOf(first) !== 0) return p;
  const rest = s.slice(first.length); if (rest.length < 3 || rest[0] !== ln.toLowerCase()) return p;
  return Object.assign({}, p, { last_name: rest[0].toUpperCase() + rest.slice(1) });
}

function register(app, deps) {
  const db = deps.db, read = deps.read, write = deps.write, sleep = deps.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  let ready = null, busy = false, last = null;
  const ensure = function () { return ready || (ready = (async function () {
    await require("./reply-desk/store").ensureSchema(db);
    await db.query("CREATE TABLE IF NOT EXISTS engine_settings (k TEXT PRIMARY KEY, v TEXT)");
    await db.query("CREATE TABLE IF NOT EXISTS bh_log (key TEXT PRIMARY KEY, state TEXT NOT NULL, person_id INTEGER, note_id INTEGER, why TEXT, data JSONB, at TIMESTAMPTZ DEFAULT NOW())");
    await db.query("ALTER TABLE reply_desk_messages ADD COLUMN IF NOT EXISTS bh_key TEXT, ADD COLUMN IF NOT EXISTS free_at TIMESTAMPTZ");
    await db.query("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS msg_chat_id TEXT, ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS msg_channel TEXT");
  })().catch(function (e) { ready = null; throw e; })); };
  const entry = function (key) { return db.getOne("SELECT * FROM bh_log WHERE key=$1", [key]); };
  const mark = function (key, state, o) { o = o || {}; return db.query("INSERT INTO bh_log (key,state,person_id,note_id,why,data,at) VALUES ($1,$2,$3,$4,$5,$6,NOW()) ON CONFLICT (key) DO UPDATE SET state=EXCLUDED.state, person_id=COALESCE(EXCLUDED.person_id,bh_log.person_id), note_id=COALESCE(EXCLUDED.note_id,bh_log.note_id), why=EXCLUDED.why, data=COALESCE(EXCLUDED.data,bh_log.data), at=NOW()", [key, state, o.person || null, o.note || null, o.why || null, o.data ? JSON.stringify(o.data) : null]); };
  const on = async function () { const r = await db.getOne("SELECT v FROM engine_settings WHERE k='bullhorn_log'"); return !!r && r.v === "on"; };

  /** Replies sent before conversations kept our side: they're in the send log. */
  const earlier = function () { return db.query("INSERT INTO reply_desk_messages (thread_pk, sender, sent_at, text) SELECT t.id, 'Rachel Neill', l.created_at, TRIM(l.draft) FROM reply_bot_log l JOIN reply_desk_threads t ON t.thread_id=l.chat_id WHERE l.action IN ('sent','sent_by_rachel') AND COALESCE(TRIM(l.draft),'')<>'' AND NOT EXISTS (SELECT 1 FROM reply_desk_messages m WHERE m.thread_pk=t.id AND m.sender LIKE 'Rachel Neill%' AND TRIM(m.text)=TRIM(l.draft))"); };
  /** Their Bullhorn person, found or created. null = waiting on Rachel or trying again later. */
  async function person(p, dry, out) {
    p = shown(p);
    if (p.candidate_id) return { id: p.candidate_id, type: "Candidate" };
    const key = "person:" + (slug(p.url) || squash(p.first_name + " " + p.last_name)), was = await entry(key);
    if (was && was.state === "done") { if (!dry) await link(p, was); return { id: was.person_id, type: (was.data && was.data.type) || "Candidate" }; }
    if (was && was.state === "ask") { out.asks++; return null; }
    if (was && was.state === "failed" && Date.now() - new Date(was.at) < 6 * 3600000) return null;
    // A create we're unsure of: give Bullhorn's search time to show it, then look again before doing anything.
    if (was && was.state === "writing" && Date.now() - new Date(was.at) < 15 * 60000) return null;
    const fn = String(p.first_name || "").replace(/[^A-Za-z' -]/g, "").trim().split(/\s+/)[0], ln = overlap.surname(p.last_name).replace(/["\\]/g, "");
    if (fn.length < 2 || ln.replace(/[^a-z]/gi, "").length < 2) { out.asks++; if (!dry) await mark(key, "ask", { why: "Their full name isn't shown", data: { p: p, choices: [] } }); return null; }
    const q = "isDeleted:0 AND lastName:\"" + ln + "\" AND firstName:" + fn.slice(0, 3).replace(/[^A-Za-z]/g, "") + "*";
    const forced = was && was.state === "new"; // Rachel said it's someone else
    // Bullhorn's search takes a while to show a new record. Without a LinkedIn link to tell them apart, use the one we just made for that name.
    const twin = !forced && !slug(p.url) && await db.getOne("SELECT person_id, data FROM bh_log WHERE key LIKE 'person:%' AND state='done' AND data->>'name'=$1 AND data->>'created'='true' AND at > NOW() - INTERVAL '1 day' LIMIT 1", [squash(p.first_name + " " + cleanLast(p.last_name))]);
    if (twin) return { id: twin.person_id, type: "Candidate" };
    const s = forced ? {} : settle(p, (await read("search/Candidate", { query: q, fields: "id,firstName,lastName,companyName,occupation,email,companyURL", count: 50 })).data || [],
      p.company ? (await read("search/ClientContact", { query: q, fields: "id,firstName,lastName,clientCorporation(name)", count: 20 })).data || [] : []);
    if (s.ask) { out.asks++; if (dry) (out.ask = out.ask || []).push(p.first_name + " " + p.last_name); else await mark(key, "ask", { why: "Same name in Bullhorn", data: { p: p, choices: s.ask } }); return null; }
    if (s.id || s.contact) {
      const hit = { person_id: s.id || s.contact, data: { type: s.contact ? "ClientContact" : "Candidate" } };
      out.found++; if (!dry) { await mark(key, "done", { person: hit.person_id, data: hit.data }); await link(p, hit); }
      return { id: hit.person_id, type: hit.data.type };
    }
    out.created++; (out.names = out.names || []).push(p.first_name + " " + cleanLast(p.last_name));
    if (dry) return { id: -1, type: "Candidate" };
    await mark(key, "writing", { data: { p: p } });
    let r;
    try { r = await write("entity/Candidate", record(p), "PUT"); } catch (e) { if (refused(e)) await mark(key, "failed", { why: e.message.slice(0, 200) }); out.failed++; console.error("[Bullhorn log] " + e.message); return null; }
    const id = r && r.changedEntityId; if (!id) return null;
    await mark(key, "done", { person: id, data: { type: "Candidate", created: true, name: squash(p.first_name + " " + cleanLast(p.last_name)) } }); await link(p, { person_id: id, data: { type: "Candidate" } });
    return { id: id, type: "Candidate" };
  }
  /** Every list this person is on now points at their record. */
  async function link(p, hit) {
    if ((hit.data && hit.data.type) === "ClientContact") return;
    if (slug(p.url)) await db.query("UPDATE sourcing_candidates SET candidate_id=$1 WHERE candidate_id IS NULL AND LOWER(COALESCE(public_linkedin_url,'')) ~ ('linkedin\\.com/in/' || $2 || '/?$')", [hit.person_id, slug(p.url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")]);
    else if (p.row_id) await db.query("UPDATE sourcing_candidates SET candidate_id=$1 WHERE candidate_id IS NULL AND id=$2", [hit.person_id, p.row_id]);
  }
  /** A LinkedIn note someone already made for this person that day, by hand or by the morning logger. Asked of Bullhorn itself: our copy runs behind. */
  async function already(who, when) {
    const list = (await read("entity/" + who.type + "/" + who.id + "/notes", { fields: "id,action,dateAdded,commentingPerson(id)", count: 100 })).data || [];
    const same = list.filter(function (n) { return /^LinkedIn/.test(n.action || "") && n.commentingPerson && (n.commentingPerson.id === RACHEL || n.commentingPerson.id === AUTOMATION) && day(n.dateAdded) === day(when); });
    const ours = new Set((await db.getAll("SELECT note_id FROM bh_log WHERE note_id IS NOT NULL AND person_id=$1", [who.id])).map(function (r) { return r.note_id; }));
    return same.find(function (n) { return !ours.has(n.id); }) || null;
  }

  async function note(key, who, o, dry, out) {
    if (await entry(key)) return;
    if (who.id > 0) { const a = await already(who, o.when); if (a) { out.already++; if (!dry) await mark(key, "already", { person: who.id, note: a.id }); return; } }
    out.notes++;
    if (dry) return;
    await mark(key, "writing", { person: who.id });
    let r;
    try { r = await write("entity/Note", { personReference: { id: who.id, _subtype: who.type }, commentingPerson: { id: RACHEL }, action: o.action, comments: o.html, dateAdded: new Date(o.when).getTime() }, "PUT"); }
    catch (e) { out.failed++; out.notes--; if (refused(e)) { await db.query("DELETE FROM bh_log WHERE key=$1", [key]); out.problem = e.message.slice(0, 160); } else await mark(key, "unsure", { why: e.message.slice(0, 200) }); return; }
    const id = r && r.changedEntityId;
    await mark(key, "done", { person: who.id, note: id });
    if (id && o.job) { try { await write("entity/Note/" + id + "/jobOrders/" + o.job, {}, "PUT"); } catch (e) { try { await write("entity/NoteEntity", { note: { id: id }, targetEntityName: "JobOrder", targetEntityID: o.job }, "PUT"); } catch (e2) { console.error("[Bullhorn log] note " + id + " not on job " + o.job + ": " + e2.message); } } }
    await sleep(700);
  }
  /** Email and cell they gave us, only where Bullhorn has nothing. */
  async function fill(who, c, dry, out) {
    if (!(c.email || c.phone) || who.type !== "Candidate" || who.id < 1) return;
    const key = "contact:" + who.id + ":" + squash(c.email + c.phone); if (await entry(key)) return;
    const b = (await read("entity/Candidate/" + who.id, { fields: "id,email,phone,mobile" })).data || {}, up = {};
    if (c.email && !b.email) up.email = c.email;
    if (c.phone && !b.phone && !b.mobile) { up.phone = c.phone; up.mobile = c.phone; }
    if (Object.keys(up).length) out.filled++;
    if (dry) return;
    if (Object.keys(up).length) await write("entity/Candidate/" + who.id, up, "POST");
    await mark(key, "done", { person: who.id });
  }

  /** When they told us they're free. Reads what they wrote, once; the date goes on their record with a note in their words. */
  async function freeDates(dry, out) {
    if (!deps.free) return;
    const rows = await db.getAll("SELECT m.id, m.text, m.sent_at, t.id AS tid, t.source, t.thread_id, t.name, t.candidate_id, t.job_id FROM reply_desk_messages m JOIN reply_desk_threads t ON t.id=m.thread_pk WHERE m.free_at IS NULL AND m.sender NOT LIKE 'Rachel Neill%' AND COALESCE(m.sent_at, NOW()) > NOW() - INTERVAL '120 days' ORDER BY m.id DESC LIMIT 300");
    const by = new Map(); rows.forEach(function (m) { if (!by.has(m.tid)) by.set(m.tid, { t: { id: m.tid, source: m.source, thread_id: m.thread_id, name: m.name, candidate_id: m.candidate_id, job_id: m.job_id }, ids: [], hint: false, newest: null }); const g = by.get(m.tid); g.ids.push(m.id); if (!g.newest || new Date(m.sent_at) > new Date(g.newest)) g.newest = m.sent_at || g.newest; if (avail.hint(m.text)) g.hint = true; });
    const seen = function (ids) { return dry || !ids.length ? null : db.query("UPDATE reply_desk_messages SET free_at=NOW() WHERE id = ANY($1::int[])", [ids]); };
    await seen([].concat.apply([], Array.from(by.values()).filter(function (g) { return !g.hint; }).map(function (g) { return g.ids; })));
    const hinted = Array.from(by.values()).filter(function (g) { return g.hint; }), known = hinted.length ? await who.rowsFor(db, hinted.map(function (g) { return g.t; })) : new Map();
    // Conversations with a sure record first, so ones without never crowd the rest out.
    const sure = function (g) { const r = known.get(g.t.id); return !!(r && r.candidate_id); };
    const todo = hinted.filter(sure).slice(0, 8).concat(hinted.filter(function (g) { return !sure(g); }));
    for (const g of todo) {
      // Only a record we're sure is theirs: the one their job-list entry points at (found by LinkedIn link, email or employer, or
      // answered by Rachel). A conversation matched to Bullhorn by name alone could be someone else, so it's never written to.
      const t = g.t, r = known.get(t.id), id = r && r.candidate_id;
      if (!id) { if (g.newest && Date.now() - new Date(g.newest) > 3 * 864e5) await seen(g.ids); continue; } // no record yet: tried again for three days, then left
      const msgs = (await db.getAll("SELECT sender, sent_at, text FROM reply_desk_messages WHERE thread_pk=$1 ORDER BY sent_at NULLS FIRST, id", [t.id])).map(function (m) { return { ours: /^Rachel Neill/.test(m.sender), text: m.text, at: m.sent_at }; });
      let f;
      // The AI didn't answer: one more go on a later run, then these messages are left, so a bad reply can't be paid for all day.
      try { f = await deps.free(msgs, Date.now()); } catch (e) { console.error("[Bullhorn log] free date: " + e.message); if (!dry) { const k = "freetry:" + t.id + ":" + g.ids[0]; if (await entry(k)) await seen(g.ids); else await mark(k, "tried", { why: e.message.slice(0, 200) }); } continue; }
      if (!f) { await seen(g.ids); continue; }
      const key = "free:" + id + ":" + f.date, name = String(t.name || "").split(",")[0].trim();
      if (await entry(key)) { await seen(g.ids); continue; }
      const b = (await read("entity/Candidate/" + id, { fields: "id,dateAvailable" }).catch(function () { return {}; })).data;
      if (!b || !b.id) { await seen(g.ids); continue; } // a client contact, or gone
      out.free = (out.free || 0) + 1; (out.freeNames = out.freeNames || []).push(name + ": " + avail.label(f.date));
      if (dry) continue;
      const job = (r && r.job_id) || t.job_id || null, was = b.dateAvailable && avail.iso(b.dateAvailable) !== f.date ? avail.iso(b.dateAvailable) : "", lastAt = msgs.filter(function (m) { return !m.ours && m.at; }).map(function (m) { return m.at; }).pop() || Date.now();
      await mark(key, "writing", { person: id, data: { date: f.date, said: f.said, name: name, job: job } });
      await seen(g.ids);
      try {
        await write("entity/Candidate/" + id, { dateAvailable: avail.ms(f.date) }, "POST");
        const n = await write("entity/Note", { personReference: { id: id, _subtype: "Candidate" }, commentingPerson: { id: RACHEL }, action: t.source === "recruiter" ? "LinkedIn InMail" : "LinkedIn Note", dateAdded: new Date(lastAt).getTime(),
          comments: "<b>" + (f.openNow ? "Available now" : "Available from " + esc(avail.label(f.date))) + "</b><br>" + (f.said ? "They said on LinkedIn: &ldquo;" + esc(f.said) + "&rdquo;" : "From what they said on LinkedIn.") + (job ? "<br>We were talking about #" + job + (r && r.job_title ? " " + esc(r.job_title) : "") + "." : "") + (was ? "<br>Their record said " + esc(avail.label(was)) + " before." : "") }, "PUT");
        await mark(key, "done", { person: id, note: n && n.changedEntityId });
        await db.query("UPDATE candidates SET date_available=$2 WHERE id=$1", [id, avail.ms(f.date)]).catch(function () {});
      } catch (e) { out.failed++; out.free--; await mark(key, refused(e) ? "failed" : "unsure", { person: id, why: e.message.slice(0, 200) }); console.error("[Bullhorn log] free date: " + e.message); }
      await sleep(700);
    }
  }
  /** People who told us when they're free, soonest first: two weeks back to about three months out. */
  async function freeSoon() {
    await ensure();
    return (await db.getAll("SELECT * FROM (SELECT DISTINCT ON (b.person_id) b.person_id, b.data, b.at, c.first_name, c.last_name, c.occupation, c.company_name, c.status FROM bh_log b LEFT JOIN candidates c ON c.id=b.person_id WHERE b.key LIKE 'free:%' AND b.state='done' ORDER BY b.person_id, b.at DESC) x WHERE (x.data->>'date')::date BETWEEN CURRENT_DATE - 14 AND CURRENT_DATE + 100 ORDER BY (x.data->>'date')::date LIMIT 30"))
      .map(function (r) { const d = r.data || {}; return { candidateId: r.person_id, name: [r.first_name, r.last_name].filter(Boolean).join(" ") || d.name || "", title: r.occupation || "", company: r.company_name || "", status: r.status || "", date: d.date, label: avail.label(d.date), said: d.said || "", jobId: d.job || null, toldUs: r.at }; });
  }

  async function run(opts) {
    const dry = !!(opts && opts.dry), limit = (opts && opts.limit) || 25;
    if (busy) return { busy: true };
    busy = true;
    const out = { created: 0, found: 0, notes: 0, already: 0, filled: 0, asks: 0, failed: 0 };
    try {
      await ensure();
      await earlier().catch(function (e) { console.error("[Bullhorn log] earlier replies: " + e.message); });
      // 1. First messages from the job lists.
      const rows = await db.getAll("SELECT sc.id AS row_id, sc.job_id, sc.candidate_id, sc.first_name, sc.last_name, sc.title, sc.company, sc.location, sc.certs, sc.ai_read, sc.email, sc.phone, sc.li_degree, COALESCE(NULLIF(sc.public_linkedin_url,''), sc.linkedin_url) AS url, sc.msg_draft, sc.msg_subject, sc.msg_sent_at, sc.msg_chat_id, sc.msg_channel, j.title AS job_title, j.client_name" +
        " FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id=sc.job_id WHERE sc.msg_status='sent' AND sc.msg_sent_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bh_log b WHERE b.key='sent:'||sc.id) AND NOT EXISTS (SELECT 1 FROM bh_log b WHERE b.key='hold:'||sc.id AND b.at > NOW() - INTERVAL '30 minutes') ORDER BY sc.msg_sent_at DESC LIMIT $1", [limit]);
      for (const p of rows) {
        // What they've told us since, so a new record starts with their email and cell.
        const said = contactOf((await db.getAll("SELECT m.text FROM reply_desk_messages m JOIN reply_desk_threads t ON t.id=m.thread_pk WHERE t.thread_id=$1 AND m.sender NOT LIKE 'Rachel Neill%'", [p.msg_chat_id || ""])).map(function (m) { return m.text; }));
        p.email = p.email || said.email; p.phone = p.phone || said.phone;
        const w = await person(p, dry, out);
        if (!w) { if (!dry) await mark("hold:" + p.row_id, "hold"); continue; }
        const byEmail = p.msg_channel === "email";
        await note("sent:" + p.row_id, w, { when: p.msg_sent_at, job: p.job_id, action: byEmail ? "Email" : p.li_degree === 1 && p.msg_draft ? "LinkedIn Note" : "LinkedIn InMail",
          html: "<b>Rachel " + (byEmail ? "emailed them" : "messaged them on LinkedIn") + " about #" + p.job_id + " " + esc(p.job_title) + (p.client_name ? ", " + esc(p.client_name) : "") + "</b><br>" + (p.msg_draft ? esc(p.msg_draft).replace(/\n/g, "<br>") : "Recruiter message (wording not saved).") }, dry, out);
      }
      for (const f of await db.getAll("SELECT sc.id, sc.job_id, sc.candidate_id, sc.nudged_at FROM sourcing_candidates sc WHERE sc.nudged_at IS NOT NULL AND sc.candidate_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bh_log b WHERE b.key='nudge:'||sc.id) LIMIT $1", [limit]))
        await note("nudge:" + f.id, { id: f.candidate_id, type: "Candidate" }, { when: f.nudged_at, job: f.job_id, action: "LinkedIn InMail", html: "<b>Follow-up sent on LinkedIn about #" + f.job_id + "</b><br>No reply to the first message yet." }, dry, out);
      // 2. Conversations that have gone quiet.
      const threads = await db.getAll("SELECT t.id, t.source, t.thread_id, t.name, t.candidate_id, t.job_id FROM reply_desk_threads t WHERE t.column_key IS NOT NULL AND EXISTS (SELECT 1 FROM reply_desk_messages m WHERE m.thread_pk=t.id AND m.sender NOT LIKE 'Rachel Neill%')" +
        " AND EXISTS (SELECT 1 FROM reply_desk_messages m WHERE m.thread_pk=t.id AND m.bh_key IS NULL) AND NOT EXISTS (SELECT 1 FROM reply_desk_messages m WHERE m.thread_pk=t.id AND m.bh_key IS NULL AND m.sent_at > NOW() - INTERVAL '" + QUIET + "') ORDER BY t.last_at DESC NULLS LAST LIMIT $1", [limit]);
      const known = threads.length ? await who.rowsFor(db, threads) : new Map();
      for (const t of threads) {
        const r = known.get(t.id);
        if (!r && t.source !== "recruiter") { out.other = (out.other || 0) + 1; continue; } // a personal chat that isn't from a job list: the morning logger has those
        const msgs = await db.getAll("SELECT id, sender, sent_at, text, bh_key FROM reply_desk_messages WHERE thread_pk=$1 ORDER BY sent_at NULLS FIRST, id", [t.id]);
        const c = contactOf(msgs.filter(function (m) { return !/^Rachel Neill/.test(m.sender); }).map(function (m) { return m.text; }));
        const nm = String(t.name || "").split(",")[0].trim().split(/\s+/), prof = r ? null : await db.getOne("SELECT url, text FROM reply_bot_profiles WHERE chat_id=$1", [t.thread_id]).catch(function () { return null; });
        const p = r ? Object.assign({}, r, { row_id: r.id, url: r.public_linkedin_url || r.linkedin_url, email: c.email, phone: c.phone }) : { first_name: nm[0], last_name: nm.slice(1).join(" "), url: prof && prof.url, about: prof && String(prof.text || "").slice(0, 3000), email: c.email, phone: c.phone };
        const w = await person(p, dry, out); if (!w) continue;
        // The first message has its own note already.
        const sent = r && r.msg_draft ? squash(r.msg_draft) : "", fresh = msgs.filter(function (m) { return !m.bh_key && !(/^Rachel Neill/.test(m.sender) && sent && squash(m.text) === sent); });
        if (fresh.length) {
          const key = "talk:" + t.id + ":" + fresh[fresh.length - 1].id, job = r ? r.job_id : t.job_id;
          await note(key, w, { when: fresh[fresh.length - 1].sent_at || Date.now(), job: job, action: t.source === "recruiter" ? "LinkedIn InMail" : "LinkedIn Note",
            html: "<b>LinkedIn conversation" + (job ? " about #" + job + (r && r.job_title ? " " + esc(r.job_title) : "") : "") + "</b><br>" + fresh.map(function (m) { return "<b>" + (/^Rachel Neill/.test(m.sender) ? "Rachel" : esc(nm[0])) + (m.sent_at ? ", " + stamp(m.sent_at) : "") + ":</b> " + esc(m.text).replace(/\n/g, "<br>"); }).join("<br><br>") }, dry, out);
          if (!dry && await entry(key)) await db.query("UPDATE reply_desk_messages SET bh_key=$2 WHERE thread_pk=$1 AND bh_key IS NULL AND id <= $3", [t.id, key, msgs[msgs.length - 1].id]);
        } else if (!dry) await db.query("UPDATE reply_desk_messages SET bh_key='sent' WHERE thread_pk=$1 AND bh_key IS NULL", [t.id]);
        await fill(w, c, dry, out).catch(function (e) { out.failed++; console.error("[Bullhorn log] contact: " + e.message); });
      }
      await freeDates(dry, out).catch(function (e) { out.failed++; console.error("[Bullhorn log] free dates: " + e.message); });
      out.looked = rows.length + threads.length;
      return last = Object.assign({ at: new Date().toISOString(), dry: dry }, out);
    } finally { busy = false; }
  }
  async function asks() { await ensure(); return (await db.getAll("SELECT key, why, data FROM bh_log WHERE state='ask' ORDER BY at")).map(function (r) { const p = r.data.p || {}; return { key: r.key, why: r.why, name: p.first_name + " " + (p.last_name || ""), title: p.title || "", company: p.company || "", url: p.url || "", choices: r.data.choices || [] }; }); }
  /** id = it's this record; 0 = someone new. */
  async function answer(key, id) {
    const r = await entry(key); if (!r || r.state !== "ask") return false;
    if (id) { if (!(r.data.choices || []).some(function (c) { return c.id === id; })) return false; await mark(key, "done", { person: id, data: { type: "Candidate" } }); await link(r.data.p || {}, { person_id: id, data: { type: "Candidate" } }); }
    else await mark(key, "new");
    await db.query("DELETE FROM bh_log WHERE state='hold'"); return true;
  }
  if (app) {
    app.get("/api/bullhorn-log", async function (req, res) { try { await ensure(); res.json({ on: await on(), busy: busy, last: last, asks: await asks(), unsure: (await db.getOne("SELECT COUNT(*)::int n FROM bh_log WHERE state IN ('unsure','failed')")).n }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.get("/api/free-soon", async function (req, res) { try { res.json({ people: await freeSoon() }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.post("/api/bullhorn-log/run", function (req, res) { const b = req.body || {}; if (busy) return res.json({ busy: true }); last = { running: true }; run({ dry: b.dry !== false, limit: Math.min(Number(b.limit) || 25, 200) }).catch(function (e) { last = { problem: e.message }; }); res.json({ started: true }); });
    app.post("/api/bullhorn-log/on", async function (req, res) { try { await ensure(); const v = !!(req.body && req.body.on); await db.query("INSERT INTO engine_settings (k,v) VALUES ('bullhorn_log',$1) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v", [v ? "on" : "off"]); res.json({ on: v }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.post("/api/bullhorn-log/answer", async function (req, res) { try { const b = req.body || {}; res.json({ ok: await answer(String(b.key || ""), Number(b.id) || 0) }); } catch (e) { res.status(500).json({ error: e.message }); } });
  }
  if (!deps.noTimer) setInterval(function () { if (busy || !db.ready) return; ensure().then(on).then(function (y) { if (y) return run({ limit: 10 }); }).catch(function (e) { console.error("[Bullhorn log] " + e.message); }); }, 2 * 60000).unref();
  /** For a resume: the same person lookup, one at a time with the log so nobody is created twice. null = waiting on Rachel. */
  async function forPerson(p) {
    for (let i = 0; busy && i < 240; i++) await new Promise(function (r) { setTimeout(r, 1000); });
    if (busy) throw new Error("Bullhorn log is busy");
    busy = true;
    try { await ensure(); return await person(p, false, { asks: 0, found: 0, created: 0, failed: 0 }); } finally { busy = false; }
  }
  return { run: run, asks: asks, answer: answer, forPerson: forPerson, freeSoon: freeSoon };
}
module.exports = { register: register, record: record, settle: settle, place: place, contactOf: contactOf, shown: shown };
