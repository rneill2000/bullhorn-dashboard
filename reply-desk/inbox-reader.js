"use strict";
// Reply Desk — step 1: read-only inbox reader for LinkedIn Recruiter and Rachel's personal LinkedIn.
//
// LinkedIn has no messaging API, so these functions run inside Rachel's logged-in Chrome
// (Claude in Chrome / javascript_tool) and return plain JSON. They never type, click Send,
// archive or mark anything. Two side effects to know about, both LinkedIn's own:
//   - opening the Recruiter inbox auto-opens the newest thread, which marks it read
//   - opening linkedin.com/messaging does the same for the newest personal thread
// The Reply Desk, not LinkedIn's unread dot, is the source of truth for "needs a reply".
//
// Selectors were checked against the live pages on 2026-12-15. LinkedIn changes markup;
// selfCheck() fails loudly instead of returning an empty inbox that looks like "no replies".

const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * Turn LinkedIn's relative stamps into a Date.
 * Handles "10:15 AM", "Yesterday", "Mon"/"MONDAY", "Dec 10", "NOV 4, 2024".
 * Returns null for anything else so callers can flag it rather than guess.
 */
function parseLinkedInTime(raw, now) {
  const s = String(raw || "").trim();
  now = now ? new Date(now) : new Date();
  let m = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (m) {
    const d = new Date(now);
    d.setHours((+m[1] % 12) + (/pm/i.test(m[3]) ? 12 : 0), +m[2], 0, 0);
    return d;
  }
  if (/^(yesterday)$/i.test(s)) {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    d.setHours(12, 0, 0, 0);
    return d;
  }
  if (/^today$/i.test(s)) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    return d;
  }
  m = s.match(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/i);
  if (m) {
    const d = new Date(now);
    const back = ((d.getDay() - DAYS.indexOf(m[1].toLowerCase())) + 7) % 7 || 7;
    d.setDate(d.getDate() - back);
    d.setHours(12, 0, 0, 0);
    return d;
  }
  m = s.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?$/i);
  if (m) {
    const y = m[3] ? +m[3] : now.getFullYear();
    const d = new Date(y, MON[m[1].toLowerCase()], +m[2], 12);
    if (!m[3] && d > now) d.setFullYear(y - 1); // "Dec 30" read in January is last year
    return d;
  }
  return null;
}

// ---- Page-side code. Each is a self-contained function source for javascript_tool. ----

// Recruiter: run with the Messaging panel open (talent/home → inbox button).
function recruiterListInPage() {
  const cards = [...document.querySelectorAll("[data-test-conversation-card-container]")];
  return cards.map(function (c) {
    const q = function (a) { const e = c.querySelector("[" + a + "]"); return e ? (e.innerText || "").trim() : ""; };
    return {
      source: "recruiter",
      threadId: c.getAttribute("data-test-conversation-urn"),
      name: q("data-test-participant-name"),
      whenRaw: q("data-test-last-activity-time"),
      unread: !!c.querySelector('[class*="_unread-badge_"]'),
    };
  });
}

// Personal: run on linkedin.com/messaging/. The list carries no thread link, so the
// thread id is read from the URL after a row is opened (see personalThreadInPage).
function personalListInPage() {
  return [...document.querySelectorAll("li.msg-conversation-listitem")].map(function (li, i) {
    const name = (li.querySelector("[class*=participant-names]") || {}).innerText || "";
    const t = li.querySelector("time");
    return { source: "linkedin", index: i, name: name.trim(), whenRaw: t ? t.innerText.trim() : "" };
  }).filter(function (r) { return r.name; });
}

// Personal: the open thread — who said what, when. Sender is carried down a message group.
function personalThreadInPage() {
  let sender = null;
  const msgs = [...document.querySelectorAll("li.msg-s-message-list__event")].map(function (e) {
    const s = e.querySelector(".msg-s-message-group__name");
    if (s) sender = s.innerText.trim();
    const t = e.querySelector("time, .msg-s-message-group__timestamp");
    const b = e.querySelector(".msg-s-event-listitem__body");
    return { sender: sender, whenRaw: t ? t.innerText.trim() : null, text: b ? b.innerText.trim() : "" };
  }).filter(function (m) { return m.text; });
  const tm = location.pathname.match(/\/messaging\/thread\/([^/]+)/);
  return { source: "linkedin", threadId: tm ? tm[1] : null, messages: msgs };
}

// ---- Node side ----

/**
 * Keep threads with activity on/after `since`. Unparseable stamps are kept and flagged:
 * a reply the reader can't date must never be silently dropped.
 */
function inWindow(rows, since, now) {
  const s = new Date(since);
  return rows.map(function (r) {
    const when = parseLinkedInTime(r.whenRaw, now);
    return Object.assign({}, r, { when: when ? when.toISOString() : null, unparsedTime: !when });
  }).filter(function (r) { return r.unparsedTime || new Date(r.when) >= s; });
}

/** Last message is from someone other than Rachel → it needs an answer. */
function needsReply(thread, ownerName) {
  const msgs = thread.messages || [];
  if (!msgs.length) return false;
  const last = msgs[msgs.length - 1];
  return !!last.sender && last.sender.indexOf(ownerName) !== 0;
}

/** Zero rows from a page that should have rows means the markup changed, not that nobody wrote. */
function selfCheck(rows, source) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Inbox reader found no " + source + " conversations — LinkedIn markup probably changed. Not treating this as an empty inbox.");
  }
  return rows;
}

module.exports = {
  parseLinkedInTime, inWindow, needsReply, selfCheck,
  recruiterListInPage, personalListInPage, personalThreadInPage,
  REPLY_DESK_START: "2026-12-15T00:00:00-06:00",
};
