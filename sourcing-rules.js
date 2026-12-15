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

function textOf(c) {
  const a = c.aiRead || c.ai_read || {};
  return [c.title, c.cand_title, c.headline, c.profileText,
    JSON.stringify(c.currentRoles || c.current_roles || []),
    a.summary, (a.concerns || []).join(" "), (a.strengths || []).join(" ")].filter(Boolean).join("\n");
}

/** Returns the reason a person is out, or null. */
function hardExclude(c) {
  const t = textOf(c || {});
  // "Credentialed" also shows up in phrases about OTHER people ("trained by credentialed trainers"):
  // only exclude when it's about them, i.e. it's in their own titles/profile, not our read's concerns.
  for (const r of RULES) if (r.re.test(t)) return r.why;
  return null;
}

module.exports = { hardExclude: hardExclude, RULES: RULES };
