"use strict";
// Hard sourcing exclusions. These are Rachel's rules, applied in code so a profile
// read can't talk its way past them. "We would NEVER work with someone credentialed."
//
// Run on everything we know about a person: headline, every role title, the profile
// read, and the full profile text when the sourcer sends it (profileText).

const RULES = [
  { re: /\bcredential(ed|ing)?\b/i, why: "credentialed (Epic trainer credential)" },
  { re: /\b(principal|certified|credentialed)\s+trainer\b|\btrainer\b/i, why: "trainer" },
  { re: /\bat[- ]the[- ]elbow\b|\bATE\b/, why: "at-the-elbow support" },
  { re: /\bgo[- ]?live (support|specialist|resource)\b/i, why: "go-live support" },
  { re: /\bsuper[- ]?user\b/i, why: "super user" },
];

// The rules read what is about THEM: their titles, headline, current roles and our own read of them. Not the whole
// profile text: "trained 200 super users" or "worked with the principal trainers" is what an analyst or PM writes, and
// it was ruling out good people (Aileen Libengood, a PM, Dec 18 2026). The profile read judges the full text.
function textOf(c) {
  const a = c.aiRead || c.ai_read || {};
  return [c.title, c.cand_title, c.headline,
    JSON.stringify(c.currentRoles || c.current_roles || []),
    a.summary, (a.concerns || []).join(" "), (a.strengths || []).join(" ")].filter(Boolean).join("\n");
}

/** Anura only works with Epic-certified consultants. Only judged when we have their full profile text. */
function notCertified(c) {
  const t = String((c && c.profileText) || "");
  if (t.length < 300) return null; // too little to judge
  return /\b(epic)\b[\s\S]{0,80}\bcertif|\bcertif(ied|ication)\b[\s\S]{0,80}\b(epic|resolute|ambulatory|inpatient|cadence|prelude|willow|beaker|optime|anesthesia|radiant|cupid|beacon|clarity|caboodle|bridges|tapestry|hb|pb|him)\b/i.test(t)
    ? null : "no Epic certification on profile";
}

// In the full profile text only one phrase is safe to act on: a credential they hold ("Credentialed in Resolute HB").
const TEXT_RULES = [{ re: /\bcredentialed\s+in\b/i, why: "credentialed (Epic trainer credential)" }];

/** Returns the reason a person is out, or null. */
function hardExclude(c) {
  const t = textOf(c || {});
  // "Credentialed" also shows up in phrases about OTHER people ("trained by credentialed trainers"):
  // only exclude when it's about them, i.e. it's in their own titles/profile, not our read's concerns.
  for (const r of RULES) if (r.re.test(t)) return r.why;
  const full = String((c && c.profileText) || "");
  for (const r of TEXT_RULES) if (r.re.test(full)) return r.why;
  return notCertified(c);
}

module.exports = { hardExclude: hardExclude, notCertified: notCertified, RULES: RULES };
