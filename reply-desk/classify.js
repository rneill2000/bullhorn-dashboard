"use strict";
// Reply Desk — which column a conversation belongs in.
//
// Until Claude's replies are approved and switched on (step 3), nothing answers
// automatically, so every recruiting reply lands in "Needs you". Once AUTO_REPLY is on,
// routine replies move to "Claude handling" and only the playbook's ping rules go to Rachel.

const COLUMNS = ["needs_you", "handling", "waiting", "closed"];
const COLUMN_LABELS = { needs_you: "Needs you", handling: "Claude handling", waiting: "Waiting on them", closed: "Closed" };

/** "Mary Elizabeth Hernandez, PMP" / "🔆Kim Groshek" / "Tymn Neece - MT ASCP, MBA" → "mary elizabeth hernandez" etc. */
function normalizeName(raw) {
  let s = String(raw || "");
  s = s.split(/\s[-–|]\s|,/)[0];                     // drop credentials and taglines
  s = s.replace(/\([^)]*\)/g, " ");                   // nicknames in parentheses
  s = s.normalize("NFKD").replace(/[̀-ͯ]/g, ""); // accents
  s = s.replace(/[^A-Za-z' .-]/g, " ");               // emoji and symbols
  s = s.replace(/\b(dr|mr|mrs|ms)\.?\s+/i, "");
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Who is this? Recruiting threads are people in Bullhorn as candidates. Client contacts
 * are sales (Grok's lane) and are left alone. Everyone else is "unknown" and shown
 * separately so Rachel can sort them, never auto-answered.
 */
function relationship(match) {
  if (match && match.candidateId) return "candidate";
  if (match && match.contactId) return "client_contact";
  if (match && match.leadId) return "lead";
  return "unknown";
}

// Words that show a thread is about a job: a role, Epic work, contract terms, a resume.
const RECRUITING = /\b(epic|beaker|resolute|cadence|willow|prelude|ambulatory|inpatient|optime|cupid|radiant|beacon|clarity|caboodle|analyst|project manager|program manager|\bpm\b|role|position|opportunit|contract|consult|w-?2|1099|rate|hourly|onsite|on-site|remote|go-?live|job description|resume|r\u00e9sum\u00e9|certif|availab|start date|interview|recruit|anura)/i;

/** True when the conversation itself is about a job, not a personal or sales chat. */
function isRecruitingThread(messages) {
  return (messages || []).some(function (m) { return RECRUITING.test(String(m.text || "")); });
}

/**
 * Candidate exchanges only. Someone in Bullhorn as a candidate is in. Someone not in
 * Bullhorn is in only when the thread is about a job. Client contacts, leads and
 * personal chats never show.
 */
function isCandidateExchange(relationshipKind, messages) {
  if (relationshipKind === "candidate") return true;
  if (relationshipKind === "client_contact" || relationshipKind === "lead") return false;
  return isRecruitingThread(messages);
}

/**
 * @param {Object} t  { lastSender, ownerName, closed, autoReplyOn, pingReason, handoffReady }
 * @returns {string|null} a column, or null when the Reply Desk should not show it at all
 */
function columnFor(t) {
  if (!isCandidateExchange(t.relationship, t.messages)) return null; // not a candidate exchange: never shown
  if (t.closed) return "closed";
  const theySpokeLast = !!t.lastSender && String(t.lastSender).indexOf(t.ownerName) !== 0;
  if (!theySpokeLast) return "waiting";
  if (t.relationship === "unknown") return "needs_you";            // never auto-answer a stranger
  if (!t.autoReplyOn) return "needs_you";
  if (t.handoffReady || t.pingReason) return "needs_you";
  return "handling";
}

/** Plain-English reason shown on a "Needs you" card. */
function needsYouReason(t) {
  if (t.handoffReady) return "Semi-qualified — call them";
  if (t.pingReason) return t.pingReason;
  if (t.relationship === "unknown") return "Candidate not in Bullhorn yet";
  if (!t.autoReplyOn) return "Replied — waiting on you";
  return "Needs a human";
}

module.exports = { COLUMNS, COLUMN_LABELS, normalizeName, relationship, columnFor, needsYouReason, isRecruitingThread, isCandidateExchange };
