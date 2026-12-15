"use strict";
// Reads a candidate's whole resume (Bullhorn `description`, HTML) for Rachel's screening rules,
// instead of judging on title alone:
//   - mostly 3-month engagements is a red flag; want 6+ months at a client, or a couple of long stints
//   - worked directly for Epic is a plus; technical services / implementation beat QA
//   - Epic's non-compete is 12 months: near the end = viable, mid non-compete = bench, not an imminent role
//   - real build and go-lives count; "proficiency" is not a certification; current trainers are out
// Deterministic and free, so it runs on every Smart Match result. Dates in resumes are messy:
// everything it concludes is a flag to confirm, never a silent rejection.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const RANGE = new RegExp("(?:(" + MON + ")\\s*)?((?:19|20)\\d{2})\\s*(?:–|—|-|to|through)\\s*(?:(" + MON + ")\\s*)?((?:19|20)\\d{2}|present|current|now|today)", "gi");

function toText(html) {
  return String(html || "")
    .replace(/<(br|p|div|li|tr|h\d)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function monthIndex(mon, year, fallbackMonth, now) {
  if (/^(present|current|now|today)$/i.test(year)) return now.getFullYear() * 12 + now.getMonth() + 1;
  const m = mon ? MONTHS[mon.slice(0, 3).toLowerCase()] : fallbackMonth;
  return Number(year) * 12 + (m || fallbackMonth);
}

/** Every date range in the resume, with the ~160 characters before it (where the employer usually is). */
function engagements(text, now) {
  now = now || new Date();
  const out = [];
  let m;
  RANGE.lastIndex = 0;
  while ((m = RANGE.exec(text))) {
    const start = monthIndex(m[1], m[2], 1, now);
    const end = monthIndex(m[3], m[4], m[3] || /present|current|now|today/i.test(m[4]) ? 12 : 12, now);
    const months = end - start + 1;
    if (months < 1 || months > 240) continue;               // not a job range
    const context = text.slice(Math.max(0, m.index - 160), m.index + m[0].length + 60);
    out.push({ months: months, endIndex: end, current: /present|current|now|today/i.test(m[4]), context: context });
  }
  return out;
}

function readProfile(html, opts) {
  const now = (opts && opts.now) ? new Date(opts.now) : new Date();
  const text = toText(html);
  const r = { resumeChars: text.length, flags: [], pluses: [] };
  if (text.length < 400) { r.noResume = true; r.flags.push("No real resume on file — read their LinkedIn before outreach"); return r; }

  const jobs = engagements(text, now);
  r.engagements = jobs.length;
  r.shortStints = jobs.filter(j => j.months <= 4).length;
  r.longStints = jobs.filter(j => j.months >= 6).length;
  // "5 engagements all 3 months long" is the example; one or two long stints offsets it.
  r.shortStintRedFlag = jobs.length >= 3 && r.shortStints >= 3 && r.longStints < 2 ||
                        jobs.length >= 3 && r.longStints === 0;
  if (r.shortStintRedFlag) r.flags.push("Mostly short engagements (" + r.shortStints + " of " + jobs.length + " are 4 months or less)");

  // Epic employment, and how long since they left (12-month non-compete).
  const epicJobs = jobs.filter(j => /\bEpic(\s+Systems)?(\s+Corporation)?\b[^.\n]{0,40}(Verona|Madison),?\s*WI|Epic Systems Corporation|\bat Epic\b/i.test(j.context));
  r.epicEmployee = epicJobs.length > 0 || /Epic Systems Corporation|Epic Systems,\s*(Verona|Madison)|Epic \(Verona|Epic\s*[|,–-]\s*(Verona|Madison),?\s*WI/i.test(text);
  if (r.epicEmployee) {
    r.pluses.push("Worked directly for Epic");
    const epicText = epicJobs.map(j => j.context).join(" ") || text;
    if (/technical services|\bTS\b/i.test(epicText)) { r.epicRole = "technical services"; r.pluses.push("Epic technical services"); }
    else if (/implementation|project manager|application manager/i.test(epicText)) { r.epicRole = "implementation"; r.pluses.push("Epic implementation"); }
    else if (/\bQA\b|quality assurance/i.test(epicText)) { r.epicRole = "QA"; r.flags.push("Epic QA background — weaker than technical services or implementation; dig into what they built"); }
    const nowIdx = now.getFullYear() * 12 + now.getMonth() + 1;
    const lastEpic = epicJobs.filter(j => !j.current).sort((a, b) => b.endIndex - a.endIndex)[0];
    if (epicJobs.some(j => j.current)) { r.atEpicNow = true; r.flags.push("Appears to work at Epic now — not available until 12 months after they leave"); }
    else if (lastEpic) {
      const since = nowIdx - lastEpic.endIndex;
      r.monthsSinceEpic = since;
      if (since < 12) {
        r.inNonCompete = true;
        r.flags.push(since >= 9 ? "Left Epic ~" + since + " months ago — non-compete ends soon: viable" :
                                  "Left Epic ~" + since + " months ago — inside the 12-month non-compete: bench and Calendly, not an imminent role");
      }
    }
  }

  r.goLives = (text.match(/go[- ]?live/gi) || []).length;
  r.buildMentions = (text.match(/\bbuil[dt]\b|configur/gi) || []).length;
  if (r.goLives) r.pluses.push(r.goLives + " go-live mention" + (r.goLives > 1 ? "s" : ""));
  if (r.buildMentions >= 3) r.pluses.push("Real build work described");
  else r.flags.push("Little build described — ask what they built");

  const certLine = (text.match(/certif[^\n.]{0,120}/gi) || []).join(" | ");
  r.certified = /certif/i.test(certLine);
  r.proficiencyOnly = !r.certified && /proficien/i.test(text);
  if (r.proficiencyOnly) r.flags.push("Lists proficiency, not a certification");

  // Trainer / go-live support in their most recent work (first ~1,500 characters of experience).
  // Only title-like lines count: "Led the team through go-live support" in a bullet is analyst work.
  const recentTitles = text.slice(0, 2000).split("\n").map(l => l.trim())
    .filter(l => l && l.length <= 90 && !/^[•\-*·]/.test(l) && !/\b(led|managed|provided|supported|through|during)\b/i.test(l));
  if (recentTitles.some(l => /credentialed trainer|principal trainer|\bATE\b|at[- ]the[- ]elbow|go[- ]?live support (specialist|consultant|analyst|resource)|^trainer\b/i.test(l))) {
    r.recentTrainerOrSupport = true;
    r.flags.push("Recent work looks like training or go-live support");
  }
  return r;
}

/** Turn a reading into score changes and the "why" lines Smart Match shows. */
function profileFactors(r) {
  let score = 0;
  const factors = [];
  if (r.noResume) return { score: -5, factors: ["⚠️ " + r.flags[0]] };
  if (r.shortStintRedFlag) score -= 15;
  if (r.epicEmployee) score += 8;
  if (r.epicRole === "technical services" || r.epicRole === "implementation") score += 4;
  if (r.epicRole === "QA") score -= 3;
  if (r.goLives) score += Math.min(6, r.goLives * 2);
  if (r.buildMentions >= 3) score += 4;
  if (r.inNonCompete || r.atEpicNow) score -= 10;
  if (r.recentTrainerOrSupport) score -= 25;
  if (r.proficiencyOnly) score -= 4;
  r.pluses.forEach(p => factors.push("➕ " + p));
  r.flags.forEach(f => factors.push("⚠️ " + f));
  return { score: score, factors: factors };
}

module.exports = { readProfile, profileFactors, engagements, toText };
