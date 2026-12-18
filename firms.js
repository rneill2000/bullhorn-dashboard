"use strict";
// The consulting firms whose people Anura most wants to know. Rachel, Dec 17-18 2026: "Medix and Evergreen and Incisive
// have the best consultants. Pivot Point is a second." "Health Data Movers is another." "Health Data Movers belongs with Pivot Point." "We always want to track and get
// in front of anyone working there." One list, used by scoring, the job searches and the firm watch.
//   re: matches the firm in a company name or headline. Tight on purpose: EvergreenHealth is a hospital, not the firm.
//   search: what to type into LinkedIn to find its people.
const FIRMS = [
  { key: "medix", name: "Medix", tier: 1, re: /\bmedix\b/i, search: '"Medix"' },
  { key: "evergreen", name: "Evergreen Healthcare Partners", tier: 1, re: /\bevergreen\s+healthcare\s+partners\b|\bevergreen\s+hp\b/i, search: '"Evergreen Healthcare Partners"' },
  { key: "incisive", name: "Incisive", tier: 1, re: /\bincisive\b/i, search: '"Incisive"' },
  { key: "hdm", name: "Health Data Movers", tier: 2, re: /\bhealth\s+data\s+movers\b/i, search: '"Health Data Movers"' },
  { key: "pivot", name: "Pivot Point Consulting", tier: 2, re: /\bpivot\s*point\b/i, search: '"Pivot Point Consulting"' },
];
/** The firm a company name or headline belongs to, or null. */
function firmOf(text) { const t = String(text || ""); return FIRMS.find(function (f) { return f.re.test(t); }) || null; }

module.exports = { FIRMS: FIRMS, firmOf: firmOf, NAMES: FIRMS.map(function (f) { return f.name; }) };
