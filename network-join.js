"use strict";
// The network page: where an ad sends an Epic consultant (Rachel, Dec 17, 2026).
//   GET  /join       the public page. Not linked from anywhere and hidden from search engines.
//   POST /api/join   what they filled in, with an optional resume. Public, so nothing in it is trusted.
//
// Nothing goes into Bullhorn by itself. Each one waits on Today as "New from the network page"; Rachel taps
// Add to Bullhorn (their record is found or made the same careful way as for LinkedIn messages) or Not real.
//   - A hidden box only a robot fills, a form sent faster than a person can type, and too many from one place are dropped quietly.
//   - Answers are picked from fixed lists; free text is short, and it is only ever shown as text.
//   - A resume must be a PDF or Word file by its contents, not its name, and no bigger than 5 MB.

const crypto = require("crypto");
const path = require("path");
const avail = require("./availability");
const dnc = require("./do-not-contact");

const APPS = ["Resolute HB", "Resolute PB", "Claims", "SBO", "Cadence", "Prelude", "Grand Central", "HIM",
  "EpicCare Ambulatory", "ClinDoc", "Orders", "ASAP", "OpTime", "Beacon", "Stork", "Healthy Planet",
  "Willow Inpatient", "Willow Ambulatory", "Beaker", "Radiant", "Cupid", "Bugsy", "MyChart", "Cheers",
  "Bridges / integration", "Security", "Cogito, Clarity, Caboodle", "Environments"];
const CERTIFIED = ["Yes", "Proficient", "Not yet"], ROLES = ["Analyst", "Project manager", "Other"], FREE = ["now", "date", "open"];
const MAX_FILE = 5 * 1024 * 1024, PER_HOUR = 5, PER_DAY = 300, TOO_FAST_MS = 2500, RACHEL = 12;

const text = function (v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max); };
const esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
/** What kind of file the bytes really are: "pdf", "docx", "doc" or "". */
function kindOf(buf) {
  if (!buf || buf.length < 8) return "";
  if (buf.slice(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5)) return "docx";
  if (buf.readUInt32BE(0) === 0xd0cf11e0) return "doc";
  return "";
}

/**
 * body: what the page sent. Returns {junk:true} (drop quietly), {error:"..."} (tell them), or {row, file}.
 * Pure, so every rule here is tested.
 */
function parse(body, now) {
  const b = body && typeof body === "object" ? body : {};
  if (text(b.website, 10)) return { junk: true };                                   // the hidden box
  const started = Number(b.started) || 0;
  if (!started || now - started < TOO_FAST_MS || now - started > 24 * 3600000) return { junk: true };
  const first = text(b.firstName, 40), last = text(b.lastName, 60), email = text(b.email, 120).toLowerCase();
  if (first.length < 2 || last.length < 2 || !/^[\p{L}][\p{L} .'’-]*$/u.test(first) || !/^[\p{L}][\p{L} .,'’-]*$/u.test(last)) return { error: "Please add your first and last name." };
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(email)) return { error: "Please check your email address." };
  const digits = text(b.phone, 30).replace(/\D/g, ""), phone = digits.length === 11 && digits[0] === "1" ? digits.slice(1) : digits;
  if (phone && phone.length !== 10) return { error: "Please check your cell number, or leave it blank." };
  const li = text(b.linkedin, 200), m = li.match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]{3,100})\/?(?:\?.*)?$/i);
  if (li && !m) return { error: "That LinkedIn link doesn't look right. It should look like linkedin.com/in/yourname, or leave it blank." };
  const apps = (Array.isArray(b.apps) ? b.apps : []).filter(function (a, i, l) { return APPS.indexOf(a) >= 0 && l.indexOf(a) === i; });
  const other = text(b.other, 200);
  if (!apps.length && !other) return { error: "Please pick at least one Epic application." };
  const certified = CERTIFIED.indexOf(b.certified) >= 0 ? b.certified : "", role = ROLES.indexOf(b.role) >= 0 ? b.role : "", free = FREE.indexOf(b.free) >= 0 ? b.free : "open";
  const freeDate = free === "date" ? avail.clean(b.freeDate, now) : free === "now" ? avail.iso(now) : "";
  if (free === "date" && !freeDate) return { error: "Please pick the date you could start." };
  let file = null;
  if (b.resume && b.resume.data) {
    const raw = String(b.resume.data);
    if (raw.length > MAX_FILE * 1.4) return { error: "That resume is over 5 MB. Please send a smaller file." };
    const buf = Buffer.from(raw.replace(/^data:[^,]*,/, ""), "base64"), kind = kindOf(buf);
    if (buf.length > MAX_FILE) return { error: "That resume is over 5 MB. Please send a smaller file." };
    if (!kind) return { error: "Please send your resume as a PDF or Word file." };
    file = { buf: buf, name: (first + " " + last).replace(/[^\p{L} -]/gu, "").trim() + " Resume." + kind };
  }
  return { row: { first: first, last: last, email: email, phone: phone ? phone.slice(0, 3) + "-" + phone.slice(3, 6) + "-" + phone.slice(6) : "", linkedin: m ? "https://www.linkedin.com/in/" + m[1] : "",
    apps: apps, other: other, certified: certified, role: role, free: free, freeDate: freeDate }, file: file };
}

/** How many from one place in the last hour, and in all today. In memory: a restart forgets, which only loosens it briefly. */
function limiter(now) {
  now = now || Date.now;
  const by = new Map(); let day = "", total = 0;
  return function (ip) {
    const t = now(), d = new Date(t).toISOString().slice(0, 10);
    if (d !== day) { day = d; total = 0; by.clear(); }
    const list = (by.get(ip) || []).filter(function (x) { return t - x < 3600000; });
    if (list.length >= PER_HOUR || total >= PER_DAY) { by.set(ip, list); return false; }
    list.push(t); by.set(ip, list); total++;
    return true;
  };
}

/** The Bullhorn note, in plain words. Everything they typed is escaped. */
function note(r) {
  const line = function (k, v) { return v ? "<b>" + k + ":</b> " + esc(v) + "<br>" : ""; };
  return "<b>Joined our network from the web page</b><br>" + line("Epic applications", r.apps.concat(r.other ? [r.other] : []).join(", ")) + line("Certified", r.certified) + line("Does", r.role) +
    line("Could start", r.free === "now" ? "Now" : r.free === "date" && r.free_date ? avail.label(avail.iso(r.free_date)) : "Keeping options open") + line("Email", r.email) + line("Cell", r.phone) + line("LinkedIn", r.linkedin);
}

function register(app, deps) {
  const db = deps.db, allow = limiter(deps.now);
  let ready = null;
  const ensure = function () { return ready || (ready = db.query("CREATE TABLE IF NOT EXISTS network_signups (id SERIAL PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT, phone TEXT, linkedin TEXT, apps TEXT[], other TEXT, certified TEXT, role TEXT, free_kind TEXT, free_date DATE, resume_name TEXT, resume BYTEA, came_from TEXT, state TEXT NOT NULL DEFAULT 'new', person_id INTEGER, why TEXT, at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())").catch(function (e) { ready = null; throw e; })); };

  async function save(p, from) {
    await ensure();
    const r = p.row, v = [r.first, r.last, r.email, r.phone, r.linkedin, r.apps, r.other, r.certified, r.role, r.free, r.freeDate || null, p.file ? p.file.name : null, p.file ? p.file.buf : null, from];
    // The same person sending it again within a day updates theirs instead of adding another.
    const had = await db.getOne("SELECT id FROM network_signups WHERE email=$1 AND state='new' AND at > NOW() - INTERVAL '1 day' ORDER BY id DESC LIMIT 1", [r.email]);
    if (had) { await db.query("UPDATE network_signups SET first_name=$2,last_name=$3,email=$4,phone=$5,linkedin=$6,apps=$7,other=$8,certified=$9,role=$10,free_kind=$11,free_date=$12,resume_name=COALESCE($13,resume_name),resume=COALESCE($14,resume),came_from=$15,updated_at=NOW() WHERE id=$1", [had.id].concat(v)); return had.id; }
    return (await db.getOne("INSERT INTO network_signups (first_name,last_name,email,phone,linkedin,apps,other,certified,role,free_kind,free_date,resume_name,resume,came_from) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id", v)).id;
  }

  /** Rachel tapped Add to Bullhorn. Their record is found or made; the note, free date and resume go on it. */
  async function add(id) {
    await ensure();
    const r = await db.getOne("UPDATE network_signups SET state='adding', updated_at=NOW() WHERE id=$1 AND state IN ('new','asked') RETURNING *", [id]);
    if (!r) return { error: "Already handled." };
    const back = function (state, why, person) { return db.query("UPDATE network_signups SET state=$2, why=$3, person_id=COALESCE($4, person_id), updated_at=NOW() WHERE id=$1", [id, state, why || null, person || null]); };
    try {
      const all = r.apps.concat(r.other ? [r.other] : []).join(", ");
      const who = await deps.person({ first_name: r.first_name, last_name: r.last_name, title: r.role === "Project manager" ? "Epic Project Manager" : r.role === "Analyst" ? "Epic Analyst" : "", company: "", url: r.linkedin || "", email: r.email, phone: r.phone, certs: r.certified === "Yes" ? all : "",
        ai_read: { summary: "Joined our network from the web page. Epic applications: " + all + "." + (r.certified ? " Certified: " + r.certified + "." : "") } });
      if (!who) { await back("asked", "Same name in Bullhorn: answer the question on Today, then tap Add again"); return { asked: true }; }
      if (who.type !== "Candidate") { await back("held", "They're a client contact in Bullhorn", who.id); return { held: true }; }
      await db.query("UPDATE network_signups SET person_id=$2 WHERE id=$1", [id, who.id]);
      await deps.write("entity/Note", { personReference: { id: who.id, _subtype: "Candidate" }, commentingPerson: { id: RACHEL }, action: "Other", comments: note(r), dateAdded: new Date(r.at).getTime() }, "PUT");
      // Blanks only: nothing already in Bullhorn is overwritten, except a free date they just gave us themselves.
      const have = (await deps.read("entity/Candidate/" + who.id, { fields: "id,email,phone,mobile,dateAvailable" })).data || {}, up = {};
      if (r.email && !have.email) up.email = r.email;
      if (r.phone && !have.phone && !have.mobile) { up.phone = r.phone; up.mobile = r.phone; }
      if (r.free_kind !== "open" && r.free_date) up.dateAvailable = avail.ms(avail.iso(r.free_date));
      if (Object.keys(up).length) await deps.write("entity/Candidate/" + who.id, up, "POST");
      if (r.resume && deps.upload) await deps.upload(who.id, r.resume, r.resume_name);
      await back("added", null, who.id);
      return { ok: true, candidateId: who.id };
    } catch (e) { await back("new", "Couldn't finish: " + String(e.message).slice(0, 160)); throw e; }
  }

  if (app) {
    app.get("/join", function (req, res) {
      res.set("X-Robots-Tag", "noindex, nofollow").set("Cache-Control", "public, max-age=300").set("X-Frame-Options", "DENY").set("Referrer-Policy", "strict-origin-when-cross-origin");
      res.sendFile(path.join(__dirname, "public", "join.html"));
    });
    app.post("/api/join", async function (req, res) {
      try {
        const ip = String(req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim() || "unknown";
        const p = parse(req.body, Date.now());
        if (p.junk) return res.json({ ok: true });               // a robot learns nothing from the answer
        if (p.error) return res.status(400).json({ error: p.error });
        if (!allow(ip)) return res.status(429).json({ error: "We've had a lot of sign-ups from your network just now. Please try again in an hour, or email hello@anuraconnect.com." });
        await save(p, text(req.body && req.body.from, 40).replace(/[^A-Za-z0-9_-]/g, ""));
        res.json({ ok: true });
      } catch (e) { console.error("[Join] " + e.message); res.status(500).json({ error: "That didn't go through. Please try again, or email hello@anuraconnect.com." }); }
    });
    // Signed-in only from here (server.js lets only /join and /api/join through without a login).
    app.get("/api/network-signups", async function (req, res) {
      try {
        await ensure();
        const rows = await db.getAll("SELECT id, first_name, last_name, email, phone, linkedin, apps, other, certified, role, free_kind, free_date, resume_name, came_from, state, person_id, why, at FROM network_signups WHERE state IN ('new','asked','held') OR (state='added' AND updated_at > NOW() - INTERVAL '3 days') ORDER BY (state='added'), id DESC LIMIT 40");
        for (const r of rows) { try { const hit = r.state === "added" ? null : await dnc.check(db, { firstName: r.first_name, lastName: r.last_name }); r.warn = hit ? "Someone with this name is marked " + hit.status + " in Bullhorn (#" + hit.id + ")." : ""; } catch (e) { r.warn = ""; } }
        res.json({ signups: rows });
      } catch (e) { res.status(500).json({ error: e.message }); }
    });
    app.post("/api/network-signups/:id/add", async function (req, res) { try { const r = await add(Number(req.params.id) || 0); res.status(r.error ? 409 : 200).json(r); } catch (e) { res.status(502).json({ error: e.message }); } });
    app.post("/api/network-signups/:id/junk", async function (req, res) { try { await ensure(); const r = await db.query("UPDATE network_signups SET state='junk', resume=NULL, phone=NULL, linkedin=NULL, updated_at=NOW() WHERE id=$1 AND state IN ('new','asked','held')", [Number(req.params.id) || 0]); res.json({ ok: r.rowCount > 0 }); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.get("/api/network-signups/:id/file", async function (req, res) {
      try { await ensure(); const r = await db.getOne("SELECT resume_name, resume FROM network_signups WHERE id=$1 AND resume IS NOT NULL", [Number(req.params.id) || 0]); if (!r) return res.status(404).json({ error: "Not found" });
        res.set("Content-Disposition", 'attachment; filename="' + String(r.resume_name).replace(/[^\w .-]+/g, "_") + '"').set("X-Content-Type-Options", "nosniff").type("application/octet-stream").send(r.resume); } catch (e) { res.status(500).json({ error: e.message }); }
    });
  }
  return { save: save, add: add };
}

module.exports = { register: register, parse: parse, limiter: limiter, kindOf: kindOf, note: note, APPS: APPS, MAX_FILE: MAX_FILE };
