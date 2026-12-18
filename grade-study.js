"use strict";
// Grade study: what makes Anura's A and B candidates A and B.
//
// One background job reads every A and B candidate (plus a C/D sample for contrast):
// resume text, the team's notes, submissions and placements. Claude pulls the same
// facts out of each, stored per person, so the grades can be compared in plain numbers
// and the result reused to score new people ("does this look like our A's?").
//
//   POST /api/grade-study/run      start (or resume) the job; {contrast: 200}
//   GET  /api/grade-study/status   progress + cost so far
//   GET  /api/grade-study/summary  side-by-side by grade
//   GET  /api/grade-study/people?grade=A&limit=50   per-person extracts

const COMPETITORS = (process.env.COMPETITOR_FIRMS || "Evergreen,Incisive,Medix,Tegria,Nordic,Pivot Point").split(/\s*,\s*/).filter(Boolean);
const MODEL = process.env.GRADE_STUDY_MODEL || "claude-sonnet-5-5";
const CONCURRENCY = 4;

function stripHtml(s) { return String(s || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(); }

const SYSTEM = [
  require("./epic-apps").GUIDE, "",
  "You are a senior Epic healthcare IT recruiter at Anura Connect (Madison, WI). Read one candidate's resume, our team's notes and their history with us, and extract facts. Facts only, from the text; never guess. Use null when unknown.",
  "Definitions: 'build' = hands-on configuration/build in an Epic application as an analyst or consultant. A certification is not build. 'Credentialed' (e.g. 'Credentialed in Resolute HB', 'Credentialed Trainer') is a TRAINER credential, not analyst work. Trainer, principal trainer, ATE/at-the-elbow, go-live support and super user are not analyst roles. Epic alumni = Epic Systems (Verona, WI) was their EMPLOYER; give their role there (implementation/application/TS = technical services/QA/trainer/other) and when they left.",
  "Competitor firms we recruit from: " + COMPETITORS.join(", ") + ".",
  "Return ONLY JSON:",
  '{"mainApp":"the Epic application they are deepest in, e.g. Resolute HB","otherApps":["..."],"buildYears":{"<app>":years_hands_on_build},"totalEpicYears":n,"lastHandsOnBuild":"YYYY-MM or null","roleType":"analyst|consultant|lead|pm|program_manager|director|architect|trainer|ate_go_live|support|non_epic|other","seniority":"junior|mid|senior|principal","credentialed":bool,"trainerHistory":bool,"epicAlumni":bool,"epicRole":"implementation|application|technical_services|qa|trainer|other|null","epicLeftDate":"YYYY-MM or null","competitorFirms":["names from the list they worked for"],"currentEmployer":"...","currentType":"health_system_fte|consultant_w2|independent_1099|firm_fte|epic|other|unknown","stints":{"count":n,"avgMonths":n,"under6mo":n},"goLives":n,"certifications":["..."],"leadOrArchitect":bool,"remoteOk":bool,"notesSignal":"what our team notes say about quality: client feedback, extensions, rehires, red flags (one line, quote short phrases)","placedWithUs":bool,"extended":bool,"redFlags":["..."],"whyThisGrade":"one line: the most likely reason our team graded them this way, from the evidence"}',
].join("\n");

async function extract(c) {
  const resume = stripHtml(c.description).slice(0, 9000);
  const notes = (c.notes || []).map(function (n) { return "- " + (n.action || "") + ": " + stripHtml(n.comments_text).slice(0, 400); }).join("\n").slice(0, 3500);
  const hist = "Submissions: " + c.subs + ". Placements: " + (c.placements || []).map(function (p) {
    const months = p.date_begin && p.date_end ? Math.round((Number(p.date_end) - Number(p.date_begin)) / (30.4 * 864e5)) : null;
    return (p.client_name || "?") + " " + (p.job_title || "") + (months ? " (" + months + " mo)" : "") + " [" + (p.status || "") + "]";
  }).join("; ");
  const user = "OUR GRADE: " + (c.grade || "not graded yet") + "\nHEADLINE: " + (c.occupation || "") + (c.company_name ? " @ " + c.company_name : "") +
    "\nAVAILABLE: " + (c.date_available ? new Date(Number(c.date_available)).toISOString().slice(0, 10) : "unknown") +
    "\nHISTORY WITH US: " + hist + "\nOUR NOTES (newest first):\n" + (notes || "(none)") + "\nRESUME:\n" + (resume || "(no resume text)");
  let lastErr = null, usage = { input_tokens: 0, output_tokens: 0 };
  for (const maxTok of [6000, 10000]) {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTok, system: SYSTEM, messages: [{ role: "user", content: user }] }),
    });
    if (resp.status === 429 || resp.status >= 500) { await new Promise(function (r) { setTimeout(r, 4000); }); lastErr = "AI " + resp.status; continue; }
    if (!resp.ok) throw new Error("AI " + resp.status + " " + (await resp.text()).slice(0, 120));
    const j = await resp.json();
    usage.input_tokens += (j.usage && j.usage.input_tokens) || 0; usage.output_tokens += (j.usage && j.usage.output_tokens) || 0;
    const text = (j.content || []).filter(function (x) { return x.type === "text"; }).map(function (x) { return x.text || ""; }).join("");
    const m = text.match(/\{[\s\S]*\}/);
    try { return { data: JSON.parse(m ? m[0] : text), usage: usage, hasResume: resume.length > 200 }; }
    catch (e) { lastErr = "parse (" + (j.stop_reason || "?") + ", " + text.length + " chars): " + text.slice(0, 160); }
  }
  throw new Error(lastErr || "no answer");
}

/** Each person with what the read needs: resume, our newest notes, submissions and placements. */
async function loadPeople(db, ids) {
  const cands = await db.getAll("SELECT id, first_name, last_name, occupation, company_name, custom_text6 AS grade, description, date_available FROM candidates WHERE id = ANY($1)", [ids]);
  const notes = await db.getAll("SELECT person_id, action, comments_text FROM notes WHERE person_id = ANY($1) AND COALESCE(is_deleted,false) = false ORDER BY date_added DESC", [ids]);
  const subs = await db.getAll("SELECT candidate_id, COUNT(*)::int n FROM submissions WHERE candidate_id = ANY($1) GROUP BY 1", [ids]);
  const pls = await db.getAll("SELECT candidate_id, client_name, job_title, status, date_begin, date_end FROM placements WHERE candidate_id = ANY($1)", [ids]);
  const by = function (rows, k) { const m = {}; rows.forEach(function (r) { (m[r[k]] = m[r[k]] || []).push(r); }); return m; };
  const nB = by(notes, "person_id"), pB = by(pls, "candidate_id"), sB = {};
  subs.forEach(function (s) { sB[s.candidate_id] = s.n; });
  return cands.map(function (c) { return Object.assign(c, { notes: (nB[c.id] || []).slice(0, 12), placements: pB[c.id] || [], subs: sB[c.id] || 0 }); });
}

module.exports = function registerGradeStudy(app, deps) {
  const db = deps.db;
  let running = false, progress = { done: 0, total: 0, failed: 0, inTok: 0, outTok: 0, startedAt: null, lastError: null };

  async function ensure() {
    await db.query(`CREATE TABLE IF NOT EXISTS grade_study (
      candidate_id INTEGER PRIMARY KEY, grade TEXT, data JSONB, has_resume BOOLEAN,
      input_tokens INTEGER, output_tokens INTEGER, error TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
  }

  const load = function (ids) { return loadPeople(db, ids); };

  async function run(contrast) {
    running = true;
    progress = { done: 0, total: 0, failed: 0, inTok: 0, outTok: 0, startedAt: new Date().toISOString(), lastError: null };
    try {
      await ensure();
      const ab = await db.getAll("SELECT id FROM candidates WHERE custom_text6 IN ('A','B') AND id NOT IN (SELECT candidate_id FROM grade_study WHERE error IS NULL)");
      const cd = await db.getAll("SELECT id FROM candidates WHERE custom_text6 IN ('C','D') AND id NOT IN (SELECT candidate_id FROM grade_study WHERE error IS NULL) ORDER BY random() LIMIT $1", [contrast]);
      const ids = ab.concat(cd).map(function (r) { return r.id; });
      progress.total = ids.length;
      for (let i = 0; i < ids.length; i += 40) {
        const batch = await load(ids.slice(i, i + 40));
        let k = 0;
        await Promise.all(Array.from({ length: CONCURRENCY }, async function () {
          while (k < batch.length) {
            const c = batch[k++];
            try {
              const r = await extract(c);
              progress.inTok += r.usage.input_tokens || 0; progress.outTok += r.usage.output_tokens || 0;
              await db.query("INSERT INTO grade_study (candidate_id, grade, data, has_resume, input_tokens, output_tokens, error) VALUES ($1,$2,$3,$4,$5,$6,NULL) ON CONFLICT (candidate_id) DO UPDATE SET grade=EXCLUDED.grade, data=EXCLUDED.data, has_resume=EXCLUDED.has_resume, input_tokens=EXCLUDED.input_tokens, output_tokens=EXCLUDED.output_tokens, error=NULL, created_at=NOW()",
                [c.id, c.grade, JSON.stringify(r.data), r.hasResume, r.usage.input_tokens || null, r.usage.output_tokens || null]);
            } catch (e) {
              progress.failed++; progress.lastError = e.message;
              await db.query("INSERT INTO grade_study (candidate_id, grade, error) VALUES ($1,$2,$3) ON CONFLICT (candidate_id) DO UPDATE SET error=EXCLUDED.error", [c.id, c.grade, e.message.slice(0, 300)]).catch(function () {});
            }
            progress.done++;
          }
        }));
      }
    } catch (e) { progress.lastError = e.message; }
    finally { running = false; progress.finishedAt = new Date().toISOString(); }
  }

  app.post("/api/grade-study/run", async function (req, res) {
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "ANTHROPIC_API_KEY not set" });
    if (running) return res.json({ running: true, progress: progress });
    const contrast = Math.min(400, Math.max(0, Number(req.body && req.body.contrast) || 200));
    run(contrast);
    res.json({ started: true });
  });

  function cost() { return Math.round(((progress.inTok * 3 + progress.outTok * 15) / 1e6) * 100) / 100; }
  app.get("/api/grade-study/status", function (req, res) { res.json({ running: running, progress: progress, costUsd: cost() }); });

  app.get("/api/grade-study/summary", async function (req, res) {
    try {
      await ensure();
      const rows = await db.getAll("SELECT grade, data, has_resume FROM grade_study WHERE error IS NULL AND data IS NOT NULL");
      const g = {};
      for (const r of rows) {
        const d = r.data || {}; const k = r.grade || "?";
        const s = g[k] = g[k] || { n: 0, withResume: 0, roleType: {}, mainApp: {}, seniority: {}, currentType: {}, credentialed: 0, trainerHistory: 0, epicAlumni: 0, epicRole: {}, competitor: 0, competitorFirms: {}, lead: 0, placed: 0, extended: 0, buildYrs: [], epicYrs: [], avgStint: [], shortStints: 0, goLives: [], lastBuildYear: {}, redFlags: {} };
        s.n++; if (r.has_resume) s.withResume++;
        const inc = function (o, v) { if (v == null || v === "") v = "unknown"; o[v] = (o[v] || 0) + 1; };
        inc(s.roleType, d.roleType); inc(s.mainApp, d.mainApp); inc(s.seniority, d.seniority); inc(s.currentType, d.currentType);
        if (d.credentialed) s.credentialed++; if (d.trainerHistory) s.trainerHistory++;
        if (d.epicAlumni) { s.epicAlumni++; inc(s.epicRole, d.epicRole); }
        if ((d.competitorFirms || []).length) { s.competitor++; d.competitorFirms.forEach(function (f) { inc(s.competitorFirms, f); }); }
        if (d.leadOrArchitect) s.lead++; if (d.placedWithUs) s.placed++; if (d.extended) s.extended++;
        const by = d.buildYears && d.mainApp ? d.buildYears[d.mainApp] : null; if (typeof by === "number") s.buildYrs.push(by);
        if (typeof d.totalEpicYears === "number") s.epicYrs.push(d.totalEpicYears);
        if (d.stints && typeof d.stints.avgMonths === "number") s.avgStint.push(d.stints.avgMonths);
        if (d.stints && d.stints.under6mo > 1) s.shortStints++;
        if (typeof d.goLives === "number") s.goLives.push(d.goLives);
        if (d.lastHandsOnBuild) inc(s.lastBuildYear, String(d.lastHandsOnBuild).slice(0, 4));
        (d.redFlags || []).forEach(function (f) { inc(s.redFlags, String(f).toLowerCase().slice(0, 60)); });
      }
      const med = function (a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; };
      const top = function (o, n) { return Object.entries(o).sort(function (a, b) { return b[1] - a[1]; }).slice(0, n || 8); };
      const out = {};
      for (const k of Object.keys(g)) {
        const s = g[k], pct = function (x) { return Math.round(100 * x / s.n); };
        out[k] = { n: s.n, withResumePct: pct(s.withResume), roleType: top(s.roleType), mainApp: top(s.mainApp, 12), seniority: top(s.seniority), currentType: top(s.currentType),
          credentialedPct: pct(s.credentialed), trainerHistoryPct: pct(s.trainerHistory), epicAlumniPct: pct(s.epicAlumni), epicRole: top(s.epicRole), competitorPct: pct(s.competitor), competitorFirms: top(s.competitorFirms),
          leadOrArchitectPct: pct(s.lead), placedWithUsPct: pct(s.placed), extendedPct: pct(s.extended), medianBuildYrsMainApp: med(s.buildYrs), medianEpicYrs: med(s.epicYrs),
          medianAvgStintMonths: med(s.avgStint), multipleShortStintsPct: pct(s.shortStints), medianGoLives: med(s.goLives), lastBuildYear: top(s.lastBuildYear, 6), redFlags: top(s.redFlags, 10) };
      }
      res.json({ grades: out, costUsd: cost() });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/grade-study/people", async function (req, res) {
    try {
      await ensure();
      const grade = String(req.query.grade || "A").slice(0, 1);
      const limit = Math.min(300, Number(req.query.limit) || 50);
      const rows = await db.getAll("SELECT gs.candidate_id, c.first_name, c.last_name, c.occupation, gs.grade, gs.data FROM grade_study gs JOIN candidates c ON c.id = gs.candidate_id WHERE gs.grade = $1 AND gs.error IS NULL ORDER BY random() LIMIT $2", [grade, limit]);
      res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
};
module.exports.extract = extract;
module.exports.loadPeople = loadPeople;
