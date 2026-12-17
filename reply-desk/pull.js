"use strict";
// Goes and looks at Rachel's LinkedIn inboxes instead of only waiting to be told about a new message.
// Every 20 minutes from 8am to 6pm Central, hourly from 7am and until 9pm, and right away when Grok or the dashboard asks (at most every 2 minutes).
// Every look asks LinkedIn itself, never a saved copy, and that route allows 100 calls a day: this schedule uses 68.
// One list call per inbox: a conversation is opened only when its last message is new to us and theirs.
// The list already carries each conversation's newest message, and it is handed on: if the conversation itself can't
// be opened (reading conversations has its own daily limit), Rachel still sees who wrote and what they said.

const INBOXES = ["RECRUITER_PRIMARY", "CLASSIC_PRIMARY"];
const EVERY = 20 * 60000, QUIET = 60 * 60000, MIN_GAP = 2 * 60000, FIRST_LOOK = 36 * 3600000;

/** deps: { list(inbox) -> chats, norm(message), seen: {get(id), set(id, stamp)}, ours(chat, msg), theirs(chat, msg) -> bool, saveTime(iso), now? } */
function create(deps) {
  const now = deps.now || Date.now;
  let running = null, last = 0, waitUntil = 0, problem = "";
  const stamp = function (c, m) { return String(m.when || c.updated_at || "") + "|" + String(m.text || "").slice(0, 120); };

  async function once() {
    const out = { checked: 0, fresh: 0, failed: 0 }, wrong = [];
    let looked = 0;
    last = now();
    for (const inbox of INBOXES) {
      // One inbox refusing must not hide the other.
      try {
        for (const c of await deps.list(inbox)) {
          if (!c || !c.id || c.is_group) continue;
          out.checked++;
          const m = deps.norm(c.last_message || {}), s = stamp(c, m);
          if (s === "|" || (await deps.seen.get(c.id)) === s) continue;
          const when = new Date(m.when || c.updated_at || 0).getTime();
          if (when && now() - when > FIRST_LOOK) { await deps.seen.set(c.id, s); continue; } // old news
          if (m.fromUs) { await deps.ours(c, m); await deps.seen.set(c.id, s); continue; }
          if (await deps.theirs(c, m)) { out.fresh++; await deps.seen.set(c.id, s); } else out.failed++; // tried again next time
        }
        looked++;
      } catch (e) {
        wrong.push((/^RECRUITER/.test(inbox) ? "Recruiter inbox: " : "Personal inbox: ") + (deps.explain ? deps.explain(e) : e.message));
        if (e.rateLimited) { waitUntil = now() + (e.retryAfterSec ? e.retryAfterSec * 1000 : 3600000); break; }
      }
    }
    if (out.failed) wrong.push(out.failed + (out.failed === 1 ? " conversation" : " conversations") + " couldn't be opened yet");
    problem = wrong.join(". ");
    if (looked) await deps.saveTime(new Date(now()).toISOString());
    return Object.assign(out, { problem: problem });
  }
  /** Look now, unless we just did. Callers at the same moment share one look. */
  function run() {
    if (running) return running;
    if (now() < waitUntil || now() - last < MIN_GAP) return Promise.resolve({ recent: true, problem: problem });
    running = once().finally(function () { running = null; });
    return running;
  }
  function due() {
    const h = Number(new Date(now()).toLocaleString("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }));
    return h >= 7 && h < 21 && now() - last >= (h >= 8 && h < 18 ? EVERY : QUIET);
  }
  return { run: run, due: due, problem: function () { return problem; } };
}

module.exports = { create: create, current: null };
