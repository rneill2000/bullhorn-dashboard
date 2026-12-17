"use strict";
// "Never reach out to a DNU" (Rachel, Dec 17, 2026). One place answers: may we contact this person?
// Every way a message can leave asks here first: first messages, replies, follow-up bumps, and the emails and texts Grok sends.
//
//   - DNU, Do Not Use and Do Not Contact all count, however the status is worded ("DNU - per client").
//   - We look at their own Bullhorn record when we know which one it is, and at everyone in Bullhorn with the same name.
//     A same-name DNU stops the message too: we'd rather hold one than contact someone we were told not to.
//   - If Bullhorn's copy can't be read, the answer is "don't send". A failed check never lets a message through.

const overlap = require("./sourcing-overlap");

const NEVER = /(^|[^a-z])(dnu|do not use|do not contact)([^a-z]|$)/i;
const NEVER_SQL = "(^|[^a-z])(dnu|do not use|do not contact)([^a-z]|$)";
function neverContact(status) { return NEVER.test(String(status || "")); }

/** "Richard O-Godson PMP MBA" -> {first: "richard", last: "o-godson"}. */
function nameOf(first, last) {
  if (last === undefined) { const w = String(first || "").split(",")[0].trim().split(/\s+/); first = w[0]; last = w.slice(1).join(" "); }
  return { first: String(first || "").trim().split(/\s+/)[0].toLowerCase(), last: overlap.surname(last) };
}

/**
 * who: { candidateId?, firstName?, lastName? } or { candidateId?, name? }.
 * Returns null when they may be contacted, or { status, id, sure }: sure = it's their own record; false = someone with their name.
 * Throws if Bullhorn's copy can't be read. Callers must treat a throw as "don't send".
 */
async function check(db, who) {
  who = who || {};
  if (who.candidateId) {
    const c = await db.getOne("SELECT id, status FROM candidates WHERE id = $1", [who.candidateId]);
    if (c && neverContact(c.status)) return { status: String(c.status).trim(), id: c.id || who.candidateId, sure: true };
  }
  const n = who.name !== undefined ? nameOf(who.name) : nameOf(who.firstName, who.lastName);
  if (n.first.length < 2 || n.last.replace(/[^a-z]/g, "").length < 2) return null; // a hidden last name ("Kim S.") is nobody's name
  const twin = await db.getOne("SELECT id, status FROM candidates WHERE LOWER(SPLIT_PART(TRIM(first_name),' ',1)) = $1 AND LOWER(TRIM(last_name)) LIKE $2 AND status ~* $3 ORDER BY id LIMIT 1", [n.first, n.last.replace(/[\\%_]/g, "\\$&") + "%", NEVER_SQL]);
  if (!twin) return null;
  // "Lee" also finds "Leeson": only the same surname counts.
  const full = await db.getOne("SELECT last_name FROM candidates WHERE id = $1", [twin.id]);
  if (full && overlap.surname(full.last_name) !== n.last) return null;
  return { status: String(twin.status).trim(), id: twin.id, sure: twin.id === who.candidateId };
}

/** The words Rachel sees. */
function why(hit, name) {
  return hit.sure ? "Marked " + hit.status + " in Bullhorn. Don't pursue."
    : "Someone named " + (name || "this") + " is marked " + hit.status + " in Bullhorn (#" + hit.id + "). Held in case it's them. If it's a different person, reply from LinkedIn.";
}

/** Everyone marked never-contact, as "first|surname", for checking a whole list at once. */
async function names(db) {
  const rows = await db.getAll("SELECT first_name, last_name FROM candidates WHERE status ~* $1 LIMIT 20000", [NEVER_SQL]);
  return new Set(rows.map(function (r) { const n = nameOf(r.first_name, r.last_name); return n.first + "|" + n.last; }));
}
const key = function (first, last) { const n = nameOf(first, last); return n.first + "|" + n.last; };

module.exports = { neverContact: neverContact, check: check, why: why, names: names, key: key, nameOf: nameOf, NEVER_SQL: NEVER_SQL };
