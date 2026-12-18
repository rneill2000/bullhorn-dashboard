"use strict";
// Bella's reply bot: real-time back and forth on LinkedIn through Unipile.
//
//   POST /api/unipile/webhook?key=...   Unipile "message_received" event (public path, key-checked)
//   GET  /api/reply-bot/status          mode, connection, recent actions (signed in)
//
// Flow: a candidate writes -> Unipile calls the webhook within seconds -> we pull the whole
// thread, the job they were contacted about and the playbook rules -> Claude drafts the next
// message and says whether it is routine -> hard guards in code check it -> routine replies are
// sent after a human-paced pause; everything else goes to Rachel (Reply Desk + email/text) with
// the draft attached.
//
// Modes (REPLY_BOT_MODE): "off" (ignore), "draft" (never send; escalate everything with a
// draft; default), "auto" (send routine replies). Flip to auto only after a day of drafts.

const store = require("./store");
const pull = require("./pull");
const clientMatch = require("../client-match");
const dnc = require("../do-not-contact");
const sourcingRules = require("../sourcing-rules");
const epicApps = require("../epic-apps");

const MODE = function () { return (process.env.REPLY_BOT_MODE || "draft").toLowerCase(); };
const OWNER_NAME = process.env.REPLY_DESK_OWNER || "Rachel Neill";
const CALENDLY = "https://calendly.com/d/cxjx-97d-gjq/anura-connect-intro-call";
const MAX_BOT_TURNS = 4;           // bot messages in a row before Rachel must step in
const MIN_DELAY_MS = 45 * 1000;    // human-paced: 45s-150s before replying
const MAX_DELAY_MS = 150 * 1000;

// Things only Rachel answers. Checked against the candidate's message AND the draft.
const HARD_STOPS = [
  { re: /\$\s?\d|\b\d{2,3}\s?(\/|per\s)(hr|hour)\b|\b(rate|pay|salary|compensation|bill rate|w-?2|1099|c2c|corp[- ]to[- ]corp|benefits|per diem|split)\b/i, why: "pay or rate" },
  { re: /\b(interview|submit(ted)?|submission|offer|start date|contract (length|extension)|background check|onboard)/i, why: "submittal, interview or offer stage" },
  { re: /\b(stop|unsubscribe|remove me|do not contact|don'?t contact|not interested in hearing)\b/i, why: "asked us to stop" },
  { re: /\b(lawyer|attorney|complain|report you|harass)/i, why: "complaint" },
  { re: /\b(non-?compete|noncompete)\b/i, why: "non-compete question" },
];

// Referral-bonus wording is our standard ask, not pay talk.
function scrubReferral(t) { return String(t || "").replace(/\b(we\s+)?(do\s+)?(also\s+)?(pay|offer|have)\s+(out\s+)?a\s+referral\s+bonus\b|\breferral\s+bonus(es)?\b/gi, " "); }
function guard(candidateText, draft, clients) {
  const reasons = [];
  const c = scrubReferral(candidateText), d = scrubReferral(draft);
  for (const h of HARD_STOPS) {
    if (h.re.test(c) || h.re.test(d)) reasons.push(h.why);
  }
  const hay = " " + clientMatch.core(candidateText || "") + " ";
  for (const c of clients || []) {
    const name = typeof c === "string" ? c : c && c.name;
    const cc = clientMatch.core(name);
    if (!cc || cc.replace(/\s/g, "").length < 4) continue; // "UW", "MU" etc. would hit everything
    if (hay.indexOf(" " + cc + " ") >= 0) { reasons.push("mentions a current client (" + name + ")"); break; }
  }
  if (/if the timing works/i.test(draft || "")) reasons.push("banned phrase in draft");
  return { ok: reasons.length === 0, reasons: Array.from(new Set(reasons)) };
}

/** Email and cell the candidate gave anywhere in the thread (latest wins). */
function extractContact(messages) {
  const out = { email: null, phone: null };
  for (const m of messages || []) {
    if (m.fromUs) continue;
    const t = String(m.text || "");
    const e = t.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (e) out.email = e[0];
    const p = t.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/);
    if (p) out.phone = p[0].trim();
  }
  return out;
}

/** "Ursula Bonner, MBA PMP" -> "Ursula Bonner"; drops credentials, emoji and nicknames in quotes/parens. */
function cleanName(n) {
  return String(n || "").split(",")[0].replace(/["“”(][^"“”)]*["“”)]/g, " ")
    .replace(/[^\p{L}\p{M}' .-]/gu, " ")
    .replace(/\b(MBA|PMP|MPH|MHA|MSN|BSN|RN|CPC|CHC|PhD|MD|MS|BS|CPHIMS|CSM|Jr|Sr|II|III)\b\.?/g, " ")
    .replace(/\s+/g, " ").trim();
}

/** Which inbox a Unipile chat lives in. */
function inboxOf(chatId) { return /^RECRUITER_/.test(String(chatId || "")) ? "recruiter" : /^CLASSIC_/.test(String(chatId || "")) ? "personal" : "linkedin"; }

/** "Jason A. La Marca, MD" and "Jason La Marca" -> "jason|lamarca": first + last, no initials. */
function nameKey(n) {
  const parts = cleanName(n).toLowerCase().replace(/[.']/g, "").split(/\s+/).filter(function (w) { return w.length > 1; });
  if (!parts.length) return "";
  const particles = ["la", "le", "de", "da", "del", "van", "von", "di", "st"];
  let last = parts[parts.length - 1];
  if (parts.length > 2 && particles.indexOf(parts[parts.length - 2]) >= 0) last = parts[parts.length - 2] + last;
  return parts[0] + "|" + last;
}

// Someone who answers "no" has declined. Interest has to come from them, in words.
const SAID_NO = /\b(no|nope|not interested|no thanks|no thank you|not looking|not at this time|i'?m all set|don'?t know (of )?any ?(one|body)|do not know (of )?any ?(one|body)|no ?one comes to mind|nobody comes to mind|can'?t think of any ?(one|body)|i'?ll pass)\b/i;
const WANTS_IT = /\binterested\b(?<!not interested)|\bmyself\b|\btell me more\b|\bsend (me|over)\b|\bmore (info|information|details)\b|\bi('?m| am) (open|available)\b|\bwhat('?s| is| are) the\b|\?/i;
const PURSUES = /\b(email|cell|phone|number|resume|details|calendly|strong match|great match|good match|good fit|great fit|looks like a (strong |good |great )?(match|fit)|chat today|quick call)\b/i;
/** True when their last message turns us down and nothing in it asks about the role. */
function declined(messages) {
  const theirs = (messages || []).filter(function (m) { return !m.fromUs && m.text; }), last = theirs[theirs.length - 1];
  if (!last) return false;
  const t = String(last.text).replace(/[\u2018\u2019]/g, "'");
  return SAID_NO.test(t) && !WANTS_IT.test(t.replace(/not interested/gi, ""));
}
/**
 * The model's draft, unless it chases someone who just said no: then a one-line thank-you and nothing else.
 * (Lynn S., Dec 18 2026: "no I don't know anyone" got "your background looks like a strong match... best email and cell?")
 */
function noMeansNo(ai, ctx) {
  if (!ai || !ctx || !declined(ctx.messages) || !PURSUES.test(ai.reply || "")) return ai;
  const first = cleanName(ctx.name).split(" ")[0];
  return Object.assign(ai, { reply: "Thanks" + (first ? " " + first : "") + ", I appreciate you getting back to me!", category: "close", qualified: false, action: "escalate",
    why: "They said no and didn't ask about the role, so this is a thank-you only. Bella's first draft pursued them; it was replaced." });
}

// Rachel, Dec 18 2026: "Stop asking this on every email: Quick question: are you Epic certified in Cadence, Prelude and
// Referrals, or is Prelude a proficiency?" The resume answers it. If the model asks anyway, the question comes out.
const CERT_QUIZ = /(?:quick question(?: first)?:\s*)?(?:are|were) you (?:currently )?(?:epic[- ])?certified\b[^?]*\?|(?:quick question(?: first)?:\s*)?(?:which|what) (?:epic )?(?:applications?|apps?|modules?) are you certified in\??|(?:quick question(?: first)?:\s*)?do you (?:hold|have) (?:an? |any )?(?:active )?epic certifications?\b[^?]*\?|[^.?!]*\bcertification or a proficiency\b[^?]*\?/gi;
function noCertQuiz(ai, ctx) {
  if (!ai || !ai.reply || !CERT_QUIZ.test(ai.reply)) { CERT_QUIZ.lastIndex = 0; return ai; }
  CERT_QUIZ.lastIndex = 0;
  let reply = String(ai.reply).replace(CERT_QUIZ, " ").replace(/\s{2,}/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
  const hasResume = !!(ctx && ctx.resume) || /\bresume\b/i.test(reply);
  const pursuing = ai.fit !== "no" && !(ctx && declined(ctx.messages));
  if (pursuing && !hasResume) reply = (reply ? reply + " " : "") + "Do you have a resume you could send my way?";
  return Object.assign(ai, { reply: reply, category: pursuing && !hasResume ? "resume_ask" : ai.category });
}

/**
 * Everything a reply may draw on about the job: its fields (start, end, remote), the internal description, the team's
 * notes on the opportunity and what Bella took from it. The public posting comes last: postings get copied from other jobs.
 * The client's name is left off the first line so it is never there to repeat.
 */
async function jobFacts(db, row) {
  const b = await require("../job-brief").forMessage(db, row.job_id);
  return b ? b.text : "";
}

/** Bullhorn job priority 1 = Urgent, 2 = Hot: don't wait on self-scheduling. */
function isUrgent(job) { return !!job && (job.type === 1 || job.type === 2); }

/** How many of our messages in a row at the end of the thread were sent by the bot. */
function botStreak(messages) {
  let n = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m.fromUs) continue;
    if (m.byBot) n++; else break;
  }
  return n;
}

/** Final call: send or hand to Rachel. Pure so it can be tested. */
function decide(opts) {
  const ai = Object.assign({}, opts.ai || {});
  if (opts.excluded) ai.fit = "no"; // code rule beats the model
  const why = [];
  if (opts.mode !== "auto") why.push("draft mode");
  if (!ai.reply || !String(ai.reply).trim()) why.push("no draft");
  if (ai.action !== "send") why.push(ai.why ? "Bella: " + ai.why : "Bella flagged it for you");
  if (ai.qualified) why.push("looks qualified: your screen");
  if (!ai.fit || ai.fit === "unclear") why.push("fit unclear" + (ai.fitWhy ? ": " + ai.fitWhy : ""));
  if (ai.fit !== "yes" && (/email|cell|phone|number|calendly|call|chat today|available today/i.test(ai.reply || ""))) why.push("asks an unconfirmed person for contact or a call");
  const g = guard(opts.candidateText, ai.reply, opts.clients);
  why.push.apply(why, g.reasons);
  if (botStreak(opts.messages || []) >= MAX_BOT_TURNS) why.push(MAX_BOT_TURNS + " bot replies in a row");
  const last = (opts.messages || [])[(opts.messages || []).length - 1];
  if (last && last.fromUs) why.push("we already sent the last message");
  const contact = opts.contact || {};
  // Team gets the call only once they've said they can talk today.
  const callNow = isUrgent(opts.job) && !!contact.phone && ai.availableToday === true;
  return { send: why.length === 0, why: why, callNow: callNow };
}

function systemPrompt() {
  return [
    "You are Bella, a senior Epic recruiter at Anura Connect, a boutique Epic consulting firm in Madison, WI (Epic's backyard). You write as " + OWNER_NAME + " (President) in her LinkedIn inbox.",
    "Voice: short, warm, direct, plain. 1-4 sentences. No emojis, no exclamation stacks, no corporate filler, no em dashes. Never 'if the timing works for you'. Sign nothing.",
    "Goal: get them off LinkedIn and onto a call fast. Every reply moves one step:",
    "isCandidateConversation: true only if this thread is about recruiting this person (or their referrals) for Epic consulting work. Networking, sales, buyers (CIOs, directors), vendors, friends and 'nice to connect' notes are false.",
    epicApps.GUIDE,
    "FIT FIRST. Before asking for anything, judge whether THEY fit THIS role from their titles and our notes, like a senior Epic recruiter: what is their main application (the one their current title names first and where their years went)? Have they done hands-on build in the role's application recently, or do they only hold the credential? A credential is not build experience. An HIM/Gallery analyst who is also credentialed in HB is not an HB build analyst. Trainers, go-live support and credentialed trainers are not analysts.",
    "Anyone credentialed (Epic trainer credential, 'Credentialed in ...'), any trainer, at-the-elbow or go-live support person is fit=no, always. We only work with Epic-certified consultants: no Epic certification on their profile means fit=no. Use their LIVE LINKEDIN PROFILE below as the source of truth over our older notes. When THEIR RESUME is below, it outranks both: judge fit again from the resume, and if it shows they don't fit (another application, or no Epic work in the last two years), they are fit=no even if an earlier message treated them as a fit. Say so in fitWhy.",
    "Our ideal person: has consulted before (proven: real engagements, extensions) and likely worked at Epic; or came out of Epic recently and wants to start consulting. Former Epic staff are within a 12-month non-compete: still worth the conversation, just flag it for Rachel.",
    "Referral sources: if they're offering to check their network, naming people, or declining for themselves, they are a referral source. Thank them, answer any question they asked from the job facts, ask them to send people your way. Never ask a referral source for their own email/cell.",
    "Clients: CURRENT CLIENTS below is the complete list. If their employer isn't on it, they are not at a client; never write 'may be a client'. If it is on it, action=escalate with why='works at client <name>'.",
    "If they fit (fit=yes): follow the steps below. If they don't (fit=no): we don't pursue them. Never ask for their email/cell, never send the scheduling link, never imply they're being considered. One or two short sentences: thank them, and ask if anyone in their Epic network with deep <the role's application> build comes to mind. That's the last message unless they send a referral. If you can't tell (fit=unclear): action=escalate, why='fit unclear: <one line>', and draft a short thank-you that asks for a resume ('Do you have a resume you could send my way?'). The resume settles fit. NEVER ask whether they are Epic certified, in which applications, or whether something is a certification or a proficiency: Rachel has said to stop asking this (Dec 18 2026). Never ask an unconfirmed person for email, cell, a call or availability today.",
    "NO MEANS NO. If they answer our ask with a no ('I don't know anyone', 'not interested', 'no thanks') and say nothing about wanting the role themselves, they have declined. One line of thanks and stop: never offer to send them details, never ask for their email, cell or resume, never tell them they look like a match. Interest has to come from THEM, in words. A profile that fits is not interest.",
    "If JOB STATUS below says the job is no longer open, never offer this role or call it 'this one'. If they fit and want to hear about roles, ask for a resume for future roles; otherwise thank them.",
    "(1) First reply from them, no email/cell yet -> thank them, answer any question briefly from the job facts only, and ask for the best email and cell to send details and connect. If they say they are interested themselves, also ask for a resume (skip it if they already sent one). Nothing else.",
    "(2) We have their email or cell and the role is NOT urgent -> thank them and send the intro-call link so they can grab a time with our recruiting team: " + CALENDLY + " . The link books a call with Anura's recruiters, not with Rachel, so always say it is with our recruiting team and never say or imply the call is with Rachel (no 'time with me', no 'I'll call you').",
    "(3) Role IS urgent and we have their email or cell -> do NOT send the link, ever. With only an email: thank them and say someone from our recruiting team will reach out today. With a cell: Ask if they'd be available to chat today, and what time works. When they say yes (with or without a time), confirm someone from our team will call them today (at that time if given). If they can't today, ask for the soonest time that works. Never name who will call.",
    "(4) They're good, or might be, but not free now -> they told you a date or a contract end, so don't screen them now (no certification question; the resume answers it). One gracious line, ask when they expect to be free, and ask them to send over a resume so we can add them to our pipeline for the next role. Skip the resume ask if they already sent one. Then ask if anyone in their Epic network comes to mind (we pay a referral bonus; never say the amount). At most two questions in all.",
    "(4b) Epic-certified analyst or PM who doesn't fit THIS role but says they want to hear about others -> same resume ask for future roles, without implying they're being considered for this one. Never ask a credentialed trainer, go-live support, someone with no Epic certification, a referral source, or someone who said no to contracting altogether: thank them and ask for referrals only.",
    "(5) They ask about the role after the link is sent -> answer briefly from the job facts and point back to the call.",
    "Job facts: answer what they asked when the JOB FACTS have it (start date, remote or onsite, travel, length, hours). Never say you don't have something the facts include. The team's notes in the facts are internal: never repeat a name, a rate, the client or another candidate from them.",
    "Never: discuss pay, rates or splits (say Rachel will cover details on a quick call); confirm a client name unless the job facts include it and the candidate already knows it; promise an interview or submittal; invent job facts; ask outright 'are you interested in this role'.",
    "Examples Rachel approved (match the tone and the judgment, not the facts):",
    "- Referral source asking where the client is: 'Thanks Phylicia, appreciate you asking around! It's mostly remote with three short onsite trips. Starts 12/21 or 1/4, 3-6 months. If anyone comes to mind, send them my way. We do offer a referral bonus.'",
    "- Real fit asking for the client name (only name the client if the job facts say it can be shared): 'Thanks Ursula! It's post-live HB stabilization, mostly remote with three short onsite trips, starting 12/21 or 1/4 for 3-6 months, full-time hours. Would you be available full-time on that timeline? Best email and cell? Happy to send details and set up a quick call.'",
    "- Someone who refers names: 'Thank you, Danae, that's really helpful. I'll reach out to Stephanie and Sophie!'",
    "- Fit unclear: 'Thanks Janay, great to hear from you! Do you have a resume you could send my way?' (no certification question)",
    "- They answer that they're not Epic certified (or only credentialed): 'Thanks for letting me know, Janay. Unfortunately we only work with Epic-certified consultants, but I appreciate your time.' (fit=no, category close)",
    "- Real fit says they're interested: 'Thanks Richard, great to hear from you. What's the best email and cell to send details and connect? Do you have a resume you could send my way?'",
    "- Good, not free until spring: 'Totally understand, Dana! When do you expect to be free? If you have a resume handy, send it over and we'll add you to our pipeline for the next one.'",
    "- Not a target: 'Thanks Janay! This one needs someone deep in HB build. If anyone in your network comes to mind, I'd love an intro.'",
    "- Answers the network ask with a plain no: 'Thanks Lynn, I appreciate you getting back to me!' (category close; nothing about the role, no contact ask)",
    "- Declined, no referrals, out of contracting: 'Thank you, Waynetta, I really appreciate you thinking on it. Happy holidays!' (no link)",
    "Return ONLY JSON: {\"action\":\"send\"|\"escalate\",\"reply\":\"...\",\"category\":\"contact_ask|today_ask|call_confirm|answer_question|referral_ask|resume_ask|calendly|close|other\",\"qualified\":true|false,\"isCandidateConversation\":true|false,\"fit\":\"yes\"|\"no\"|\"unclear\",\"fitWhy\":\"main app + last hands-on build, one line\",\"availableToday\":true|false|null,\"callTime\":\"their stated time today, or empty\",\"why\":\"one short line\"}. availableToday is true only if THEY said they can talk today.",
    "Use action=escalate when: they look like a real fit (also set qualified=true), they ask about pay/rate/contract terms/interviews, they mention a current employer that may be a client, they are upset, the message is not about recruiting, or you are not sure. Still write the best draft for Rachel.",
  ].join("\n");
}

function userPrompt(ctx) {
  const lines = [];
  lines.push("CANDIDATE: " + (ctx.name || "unknown") + (ctx.headline ? " - " + ctx.headline : ""));
  if (ctx.job) {
    lines.push("JOB THEY WERE CONTACTED ABOUT: #" + ctx.job.id + " " + (ctx.job.title || ""));
    if (ctx.job.facts) lines.push("JOB FACTS (only source of truth; never quote rates):\n" + String(ctx.job.facts).slice(0, 6000));
  } else {
    lines.push("JOB: not matched. Keep it general (Epic consulting roles) and screen.");
  }
  if (ctx.job && ctx.job.status && !/accepting/i.test(ctx.job.status)) lines.push("JOB STATUS: no longer open (" + ctx.job.status + "). Do not offer this role.");
  if (ctx.job) lines.push("ROLE URGENCY: " + (isUrgent(ctx.job) ? "URGENT (do not send the scheduling link once we have a cell; Rachel calls)" : "normal"));
  const c = ctx.contact || {};
  lines.push("CONTACT WE HAVE: email " + (c.email || "none") + ", cell " + (c.phone || "none"));
  if (ctx.clients && ctx.clients.length) lines.push("CURRENT CLIENTS (complete list): " + ctx.clients.join("; "));
  if (ctx.notes) lines.push("WHAT WE KNOW ABOUT THEM:\n" + ctx.notes);
  if (ctx.resume) lines.push("THEIR RESUME (they sent it; it outranks LinkedIn and our notes):\n" + String(ctx.resume).slice(0, 7000));
  if (ctx.profileText) lines.push("LIVE LINKEDIN PROFILE (source of truth" + (ctx.resume ? " after the resume" : "") + "):\n" + String(ctx.profileText).slice(0, 6000));
  lines.push("THREAD (oldest first):");
  for (const m of ctx.messages.slice(-14)) lines.push((m.fromUs ? "US: " : "THEM: ") + String(m.text || "").slice(0, 1500));
  lines.push("Write our next message.");
  return lines.join("\n");
}

async function askClaude(ctx) {
  const sys = systemPrompt() + (ctx.lessons && ctx.lessons.length ? "\nRachel's recent corrections (newest first). Follow them; they beat the examples above:\n" + ctx.lessons.map(function (l) { return "- " + l; }).join("\n") : "");
  if (!process.env.ANTHROPIC_API_KEY) return { action: "escalate", reply: "", why: "no AI key on server" };
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.REPLY_BOT_MODEL || "claude-sonnet-5-5", max_tokens: 4000, system: sys,
      messages: [{ role: "user", content: userPrompt(ctx) }] }),
  });
  if (!resp.ok) return { action: "escalate", reply: "", why: "AI error " + resp.status };
  const j = await resp.json();
  const text = (j.content || []).filter(function (c) { return c.type === "text"; }).map(function (c) { return c.text || ""; }).join("");
  const out = noCertQuiz(noMeansNo(parseAi(text), ctx), ctx);
  Object.defineProperty(out, "_usage", { value: j.usage || {}, enumerable: false });
  return out;
}
function parseAi(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : text); } catch (e) {}
  // Cut off or malformed: salvage the reply text if we can, but never auto-send it.
  const r = String(text || "").match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
  return { action: "escalate", reply: r ? r[1].replace(/\\n/g, "\n").replace(/\\"/g, '"') : "", why: "draft incomplete" };
}

// ---- Follow-up writer: email/text Bella hands to Grok once she has contact info ----
async function writeFollowUp(kind, ctx, urgent) {
  const first = cleanName(ctx.name).split(" ")[0];
  const sys = "You write a short " + (kind === "email" ? "email" : "text message") + " from Rachel Neill, President of Anura Connect (Epic consulting, Madison WI), to a candidate who just gave her their " + (kind === "email" ? "email" : "cell") + " on LinkedIn. Plain, warm, human, American English, no em dashes, no exclamation stacks, no AI voice. " +
    (kind === "email" ? "3-6 short lines: thanks, the role in 2-3 lines from the job facts (never rate or client name unless the facts say so), then " : "1-2 sentences: thanks, then ") +
    (urgent ? "say someone from our team will call them today." : "the intro-call link to grab a time with our recruiting team (the call is with Anura's recruiters, not with Rachel, so say so): " + CALENDLY) + " Sign 'Rachel'. Return ONLY JSON {\"subject\":\"...\",\"body\":\"...\"}.";
  const user = "CANDIDATE: " + ctx.name + "\nJOB: " + (ctx.job ? "#" + ctx.job.id + " " + ctx.job.title + "\nFACTS: " + String(ctx.job.facts || "").slice(0, 2500) : "general Epic consulting") + "\nTHREAD (last messages):\n" + ctx.messages.slice(-6).map(function (m) { return (m.fromUs ? "US: " : "THEM: ") + m.text; }).join("\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.REPLY_BOT_MODEL || "claude-sonnet-5-5", max_tokens: 2000, system: sys, messages: [{ role: "user", content: user }] }) });
  if (!r.ok) throw new Error("AI " + r.status);
  const j = await r.json();
  const t = (j.content || []).filter(function (c) { return c.type === "text"; }).map(function (c) { return c.text; }).join("");
  const m = t.match(/\{[\s\S]*\}/);
  const o = JSON.parse(m ? m[0] : t);
  return { subject: o.subject || (ctx.job ? ctx.job.title : "Epic consulting") + " - Anura Connect", body: String(o.body || "").replace(/\bHi\s*,/, "Hi " + first + ",") };
}

// ---- Unipile client (API v2) ----
// One linked account (Rachel: personal + Recruiter). Override with UNIPILE_ACCOUNT_ID.
const UNI_BASE = function () { return (process.env.UNIPILE_BASE || "https://api.unipile.com/v2").replace(/\/+$/, ""); };
const UNI_ACC = function () { return process.env.UNIPILE_ACCOUNT_ID || "acc_01m9xn4tm6fq8am028bf3metcm"; };
function uniOn() { return !!process.env.UNIPILE_API_KEY; }
const unipileApi = require("../unipile");
const resumes = require("../resumes");
const uniClient = unipileApi.create({ base: UNI_BASE, account: UNI_ACC, key: function () { return process.env.UNIPILE_API_KEY; } });
const uni = function (path, init, maxAge) { return uniClient.call(path, init, { maxAge: maxAge }); };
const perPage = function (inbox) { return /^CLASSIC/.test(inbox) ? 20 : 50; }; // the personal inbox refuses bigger pages
const blocked = function (e) { return !!(e && (e.rateLimited || e.status === 401)); }; // trying again right away only makes it worse
function items(j) { return (j && (j.items || j.data || j.messages || j.chats)) || (Array.isArray(j) ? j : []); }
/** Normalize a v1 or v2 message object. */
function normMsg(m) {
  const fromUs = m.is_sender === 1 || m.is_sender === true || m.from_me === true || m.direction === "outbound" || m.direction === "sent";
  const files = resumes.filesOf(m), text = m.text || m.body || m.content || "";
  return { id: m.id || m.message_id || m.provider_id, fromUs: fromUs, files: files, text: text || (files.length ? "[Sent a file: " + files.map(function (f) { return f.name; }).join(", ") + "]" : ""), when: m.timestamp || m.created_at || m.date };
}
async function chatMessages(chatId) {
  const list = items(await uni("/" + UNI_ACC() + "/chats/" + encodeURIComponent(chatId) + "/messages?limit=30", undefined, 30)).map(normMsg);
  list.sort(function (a, b) { return new Date(a.when || 0) - new Date(b.when || 0); }); // oldest first
  return list;
}
/** What we already hold of a conversation plus their newest message from the inbox list: used when LinkedIn won't let us open it. */
function withLatest(held, last) {
  const out = (held || []).filter(function (m) { return m && m.text; }).slice();
  const text = String((last && last.text) || "").trim();
  if (!text) return out;
  const at = last.when ? new Date(last.when).getTime() : NaN;
  const have = out.some(function (m) { const t = m.when ? new Date(m.when).getTime() : NaN; return !!m.fromUs === !!last.fromUs && String(m.text).trim() === text && (isNaN(t) || isNaN(at) || Math.abs(t - at) < 600000); });
  if (!have) out.push(last);
  return out;
}
const PARTIAL = "couldn't re-read the whole conversation (LinkedIn's daily limit)";
async function chatInfo(chatId) {
  try { return await uni("/" + UNI_ACC() + "/chats/" + encodeURIComponent(chatId)); } catch (e) { return null; }
}
/** The other person in a 1:1 chat, then their full LinkedIn profile as plain text. */
async function otherUserId(chatId) {
  for (const path of ["/chats/" + encodeURIComponent(chatId) + "/participants", "/chats/" + encodeURIComponent(chatId)]) {
    try {
      const j = await uni("/" + UNI_ACC() + path);
      const list = items(j).length ? items(j) : (j.attendees || j.participants || []);
      const other = list.find(function (a) { return !(a.is_self || a.self || a.is_me || a.is_account_owner); });
      const id = other && (other.provider_id || other.user_id || other.id || other.public_identifier);
      if (id) { otherUserId.last = other; return id; }
    } catch (e) { /* try the next shape */ }
  }
  return null;
}
function flattenProfile(p) {
  if (!p) return "";
  const out = [];
  const push = function (v) { if (v != null && String(v).trim()) out.push(String(v).trim()); };
  push(p.headline); push(p.summary || p.about);
  (p.work_experience || p.experience || p.experiences || []).forEach(function (e) {
    push([e.position || e.title, e.company || e.company_name, [e.start, e.end].filter(Boolean).join("-"), e.description].filter(Boolean).join(" | "));
  });
  (p.certifications || []).forEach(function (c) { push("Certification: " + [c.name, c.organization || c.authority].filter(Boolean).join(" - ")); });
  (p.skills || []).slice(0, 40).forEach(function (k) { push("Skill: " + (k.name || k)); });
  const text = out.join("\n");
  return text.length > 200 ? text : JSON.stringify(p).slice(0, 12000);
}
async function liveProfile(db, chatId) {
  const cached = await db.getOne("SELECT text FROM reply_bot_profiles WHERE chat_id = $1 AND fetched_at > NOW() - INTERVAL '7 days'", [chatId]).catch(function () { return null; });
  if (cached) return cached.text;
  const uid = await otherUserId(chatId);
  if (!uid) { await db.query("INSERT INTO reply_bot_profiles (chat_id, text, error, fetched_at) VALUES ($1,'', 'no participant id', NOW() - INTERVAL '6 days 23 hours') ON CONFLICT (chat_id) DO UPDATE SET error=EXCLUDED.error", [chatId]).catch(function () {}); return ""; }
  let p = null;
  let lastErr = "";
  for (const path of ["/users/" + encodeURIComponent(uid) + "?with_sections=linkedin_*", "/linkedin/recruiter/profiles/" + encodeURIComponent(uid), "/users/" + encodeURIComponent(uid)]) {
    try { p = await uni("/" + UNI_ACC() + path); if (p && Object.keys(p).length > 3) break; } catch (e) { lastErr = e.message; p = null; }
  }
  if (!p) { await db.query("INSERT INTO reply_bot_profiles (chat_id, user_id, text, error, fetched_at) VALUES ($1,$2,'',$3, NOW() - INTERVAL '6 days 23 hours') ON CONFLICT (chat_id) DO UPDATE SET user_id=EXCLUDED.user_id, error=EXCLUDED.error", [chatId, uid, lastErr.slice(0, 300)]).catch(function () {}); return ""; }
  await require("../profile-budget").create(db).spent("replies");
  const text = flattenProfile(p).slice(0, 12000);
  const pub = (p && (p.public_profile_url || (p.public_identifier && "https://www.linkedin.com/in/" + p.public_identifier))) ||
    (otherUserId.last && (otherUserId.last.profile_url || (otherUserId.last.public_identifier && "https://www.linkedin.com/in/" + otherUserId.last.public_identifier))) || null;
  await db.query("INSERT INTO reply_bot_profiles (chat_id, user_id, text, url, error, fetched_at) VALUES ($1,$2,$3,$4,NULL,NOW()) ON CONFLICT (chat_id) DO UPDATE SET user_id=EXCLUDED.user_id, text=EXCLUDED.text, url=COALESCE(EXCLUDED.url, reply_bot_profiles.url), error=NULL, fetched_at=NOW()", [chatId, uid, text, pub]).catch(function () {});
  return text;
}

/** Changes whenever the conversation does, so an old draft never shows under a new message. */
function draftStamp(t) { return t ? new Date(t.last_at || 0).toISOString() + "|" + String(t.last_text || "").slice(0, 200) : ""; }

async function sendChat(chatId, text) {
  return uni("/" + UNI_ACC() + "/chats/" + encodeURIComponent(chatId) + "/messages/send", { method: "POST", body: JSON.stringify({ text: text }) });
}
/** Webhook payloads differ by version; pull out what we need. */
function parseEvent(b) {
  b = b || {};
  const d = b.data || b.payload || {};
  const msg = d.message || b.message_object || {};
  return {
    event: b.event || b.type || b.trigger_event || "",
    chatId: b.chat_id || d.chat_id || (d.chat && d.chat.id) || msg.chat_id || null,
    accountId: b.account_id || d.account_id || (b.account && b.account.id) || null,
    senderName: (b.sender && b.sender.attendee_name) || (d.sender && (d.sender.name || d.sender.attendee_name)) || (msg.sender && msg.sender.name) || null,
    // v2 sends the message itself. With it we know who wrote it without opening the conversation.
    // Only a plain new message is trusted this way; an edit, deletion or event (reaction, read) is read from LinkedIn as before.
    last: [b, msg].map(function (m) { return m && m.is_sender !== undefined && (m === msg || b.object === "Message") && !m.is_event && !m.is_edited && !m.is_deleted && m.timestamp ? normMsg(m) : null; }).filter(Boolean)[0] || null,
  };
}

// ---- Escalation: email now, text when Twilio is configured ----
function list(v) { return String(v || "").split(/[,\s]+/).filter(Boolean); }
async function notifyRachel(subject, body, opts) {
  opts = opts || {};
  const out = [];
  const emails = list(process.env.REPLY_BOT_ALERT_EMAIL || "rachel@anuraconnect.com").concat(opts.team ? list(process.env.REPLY_BOT_TEAM_EMAILS) : []);
  const to = emails[0];
  if (process.env.SENDGRID_API_KEY && to) {
    try {
      const r = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST", headers: { Authorization: "Bearer " + process.env.SENDGRID_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ personalizations: Array.from(new Set(emails)).map(function (e) { return { to: [{ email: e }] }; }), from: { email: process.env.SENDGRID_FROM_EMAIL || to, name: "Bella" },
          subject: subject, content: [{ type: "text/plain", value: body }] }),
      });
      out.push("email " + r.status);
    } catch (e) { out.push("email failed"); }
  }
  const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
  const cells = Array.from(new Set(list(process.env.REPLY_BOT_ALERT_SMS).concat(opts.team ? list(process.env.REPLY_BOT_TEAM_SMS) : [])));
  for (const cell of (sid && tok && from) ? cells : []) {
    try {
      const r = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
        method: "POST", headers: { Authorization: "Basic " + Buffer.from(sid + ":" + tok).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ From: from, To: cell, Body: (opts.sms || subject + "\n" + body).slice(0, 1500) }).toString(),
      });
      out.push("sms " + r.status);
    } catch (e) { out.push("sms failed"); }
  }
  return out;
}

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/**
 * May we write to the person behind this conversation? null = yes. Otherwise { status, id, sure, chatId, why }.
 * t: a reply_desk_threads row (or null with a name). Throws if Bullhorn's copy can't be read: callers must not send.
 */
async function dnuFor(db, t, name) {
  if (!t && !name) return null;
  const row = t ? (await require("./who").rowsFor(db, [t])).get(t.id) : null;
  const who = cleanName((t && t.name) || name || "");
  const hit = await dnc.check(db, { candidateId: (row && row.candidate_id) || (t && t.candidate_id) || null, name: who });
  return hit ? Object.assign(hit, { chatId: t ? t.thread_id : null, why: dnc.why(hit, who) }) : null;
}

module.exports = function registerReplyBot(app, deps) {
  const db = deps.db;
  const inflight = new Set();
  let schema = null;
  function ready() {
    if (!schema) schema = (async function () {
      await store.ensureSchema(db);
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_log (
        id SERIAL PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT, candidate_text TEXT, draft TEXT,
        action TEXT NOT NULL, why TEXT, category TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.query("ALTER TABLE reply_bot_log ADD COLUMN IF NOT EXISTS email TEXT, ADD COLUMN IF NOT EXISTS phone TEXT, ADD COLUMN IF NOT EXISTS job_id INTEGER, ADD COLUMN IF NOT EXISTS claimed_by TEXT, ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ");
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_metrics (
        id SERIAL PRIMARY KEY, chat_id TEXT, received_at TIMESTAMPTZ, their_msg_at TIMESTAMPTZ, decided_at TIMESTAMPTZ,
        sent_at TIMESTAMPTZ, action TEXT, ai_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, model TEXT)`);
      await db.query(`CREATE TABLE IF NOT EXISTS reply_desk_drafts (thread_pk INTEGER PRIMARY KEY REFERENCES reply_desk_threads(id) ON DELETE CASCADE, stamp TEXT NOT NULL, payload JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.query(`CREATE TABLE IF NOT EXISTS bot_feedback (id SERIAL PRIMARY KEY, chat_id TEXT, name TEXT, text TEXT NOT NULL, draft TEXT, by_user TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.query(`CREATE TABLE IF NOT EXISTS bot_not_targets (chat_id TEXT PRIMARY KEY, name TEXT, reason TEXT, by_user TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
      await db.query("ALTER TABLE reply_bot_profiles ADD COLUMN IF NOT EXISTS error TEXT").catch(function () {});
      await db.query("ALTER TABLE reply_bot_profiles ADD COLUMN IF NOT EXISTS url TEXT").catch(function () {});
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_profiles (chat_id TEXT PRIMARY KEY, user_id TEXT, text TEXT, fetched_at TIMESTAMPTZ)`);
      await db.query(`CREATE TABLE IF NOT EXISTS reply_bot_sent (provider_message_id TEXT PRIMARY KEY, chat_id TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
    })().catch(function (e) { schema = null; throw e; });
    return schema;
  }

  /** The conversation from our own copy: what the Reply Desk kept, or at least the first message we sent them. */
  async function heldMessages(chatId) {
    const rows = await store.transcript(db, chatId).catch(function () { return []; });
    if (rows.length) return rows.map(function (r) { return { fromUs: String(r.sender || "").indexOf(OWNER_NAME) === 0, text: r.text, when: r.sent_at }; });
    const first = await db.getOne("SELECT msg_draft, msg_sent_at FROM sourcing_candidates WHERE msg_chat_id = $1 AND msg_status = 'sent' ORDER BY msg_sent_at DESC NULLS LAST LIMIT 1", [chatId]).catch(function () { return null; });
    return first && first.msg_draft ? [{ fromUs: true, text: first.msg_draft, when: first.msg_sent_at }] : [];
  }

  async function context(chatId, ev) {
    let raw, partial = false;
    try { raw = await chatMessages(chatId); }
    catch (e) {
      // Reading conversations is used up for the day, but the inbox list gave us their newest message: work from that
      // and our own copy instead of leaving Rachel with "couldn't be opened". Never sent without her.
      if (!e.rateLimited || !ev.last || !ev.last.text || ev.last.fromUs) throw e;
      raw = withLatest(await heldMessages(chatId), ev.last); partial = true;
    }
    const botIds = new Set((await db.getAll("SELECT provider_message_id FROM reply_bot_sent WHERE chat_id = $1", [chatId])).map(function (r) { return r.provider_message_id; }));
    const messages = raw.filter(function (m) { return m.text; }).map(function (m) { return Object.assign(m, { byBot: botIds.has(m.id) }); });
    let name = ev.senderName;
    if (!name) {
      const info = await chatInfo(chatId);
      const att = info && (info.attendees || info.participants || []);
      const other = (att || []).find(function (a) { return !(a.is_self || a.self || a.is_me); });
      name = (other && (other.name || other.display_name || other.attendee_name)) || (info && (info.name || info.title)) || "Unknown";
    }
    const parts = cleanName(name).split(/\s+/);
    let job = null, notes = "";
    const row = await db.getOne(
      "SELECT sc.job_id, sc.review_note, sc.ai_read, sc.title AS cand_title, sc.current_roles, j.title, j.type, j.status AS job_status, j.public_description, j.description, j.custom_text1, j.years_required, j.employment_type, j.on_site, j.start_date, j.date_end FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id = sc.job_id " +
      "WHERE LOWER(sc.first_name) = LOWER($1) AND LOWER(sc.last_name) = LOWER($2) ORDER BY sc.msg_sent_at DESC NULLS LAST LIMIT 1",
      [parts[0] || "", parts.slice(1).join(" ") || ""]).catch(function () { return null; });
    if (row && row.job_id) {
      job = { id: row.job_id, title: row.title, type: row.type == null ? null : Number(row.type), status: row.job_status || "", facts: await jobFacts(db, row) };
      const ai = row.ai_read || {};
      const roles = (row.current_roles || []).map(function (r) { return [r.title, r.company, r.employmentType].filter(Boolean).join(" @ "); }).join("; ");
      notes = [row.cand_title && "Headline: " + row.cand_title, roles && "Current roles: " + roles, ai.verdict && "Sourcing verdict: " + ai.verdict,
        ai.summary, ai.lastInApp && "Last hands-on in role's app: " + ai.lastInApp, (ai.concerns || []).length && "Concerns: " + ai.concerns.join("; "), row.review_note && "Rachel's note: " + row.review_note].filter(Boolean).join("\n");
    }
    const profileText = await liveProfile(db, chatId);
    const marked = await db.getOne("SELECT reason FROM bot_not_targets WHERE chat_id = $1", [chatId]).catch(function () { return null; });
    const excluded = marked ? "Rachel marked not a target" + (marked.reason ? ": " + marked.reason : "") : sourcingRules.hardExclude({ cand_title: row && row.cand_title, current_roles: row && row.current_roles, ai_read: row && row.ai_read, profileText: profileText });
    if (excluded) notes = "HARD NO: " + excluded + ". fit=no.\n" + notes;
    if (partial) notes = "NOTE: LinkedIn's daily limit stopped us re-reading this conversation. Below is their newest message plus what we had saved; an earlier message of theirs may be missing, so don't assume you've seen everything.\n" + notes;
    const lessons = (await db.getAll("SELECT text, name FROM bot_feedback ORDER BY id DESC LIMIT 25").catch(function () { return []; })).map(function (r) { return (r.name ? "(" + r.name + ") " : "") + r.text; });
    const cv = await db.getOne("SELECT text FROM resume_files WHERE source = 'linkedin' AND ref->>'chat' = $1 AND COALESCE(text,'') <> '' ORDER BY id DESC LIMIT 1", [chatId]).catch(function () { return null; });
    return { lessons: lessons, name: name, messages: messages, job: job, notes: notes, profileText: profileText, resume: cv ? cv.text : "", contact: extractContact(messages), excluded: excluded, partial: partial };
  }

  const BASE = function () { return process.env.BASE_URL || "https://dashboard.anuraconnect.com"; };
  const CLAIM_WAIT_MS = 10 * 60 * 1000;

  async function callAlert(id, ctx, lastThem, isRetry) {
    const claim = BASE() + "/reply-bot/claim/" + id;
    const head = (isRetry ? "STILL UNCLAIMED: " : "URGENT CALL: ") + ctx.name;
    const body = "Role #" + ctx.job.id + " " + (ctx.job.title || "") + "\nAvailable today" + (ctx.callTime ? ": " + ctx.callTime : "") + "\nCell: " + ctx.contact.phone + (ctx.contact.email ? "\nEmail: " + ctx.contact.email : "") +
      "\n\nThey said: \"" + String(lastThem ? lastThem.text : "").slice(0, 300) + "\"" + (ctx.notes ? "\n\nNotes: " + ctx.notes.slice(0, 400) : "") +
      "\n\nI've got it (first tap owns the call): " + claim;
    // First alert goes to the whole team; the retry goes to Rachel only.
    await notifyRachel(head, body, { team: !isRetry, sms: head + (ctx.callTime ? " @ " + ctx.callTime : " today") + " " + ctx.contact.phone + " (#" + ctx.job.id + "). Tap to take it: " + claim });
    if (!isRetry) setTimeout(async function () {
      try {
        const r = await db.getOne("SELECT claimed_by FROM reply_bot_log WHERE id = $1", [id]);
        if (r && !r.claimed_by) await callAlert(id, ctx, lastThem, true);
      } catch (e) { console.error("[ReplyBot] claim check " + e.message); }
    }, CLAIM_WAIT_MS).unref();
  }

  // First tap wins. Signed-in team members only (the login wall covers this path).
  app.get("/reply-bot/claim/:id(\\d+)", async function (req, res) {
    try {
      await ready();
      const u = deps.getUser ? deps.getUser(req) : null;
      const who = (u && (u.name || u.email)) || "someone";
      const r = await db.getOne("UPDATE reply_bot_log SET claimed_by = $2, claimed_at = NOW() WHERE id = $1 AND action = 'call_alert' AND claimed_by IS NULL RETURNING name, phone, email, job_id, why", [Number(req.params.id), who]);
      if (r && deps.agent) {
        const whenTxt = (r.why && /urgent role/.test(r.why)) ? "today" : "today";
        await deps.agent.create({ kind: "schedule", name: r.name, jobId: r.job_id, to: r.email || r.phone,
          body: "Put a 30-minute call 'Anura screen: " + r.name + " (#" + r.job_id + ")' on " + who + "'s Outlook calendar " + whenTxt + " at the time the candidate gave (check the LinkedIn thread; if none, the next open 30 minutes). Cell: " + (r.phone || "?") + "." + (r.email ? " Email the invite to " + r.email + " from rachel@anuraconnect.com." : "") }).catch(function () {});
        await db.query("UPDATE agent_tasks SET status='pending', approved_at=NOW() WHERE kind='schedule' AND name=$1 AND status='awaiting'", [r.name]).catch(function () {}); // claiming it is the approval
      }
      const row = r || await db.getOne("SELECT name, phone, email, job_id, claimed_by, why FROM reply_bot_log WHERE id = $1", [Number(req.params.id)]);
      const esc = function (x) { return String(x == null ? "" : x).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
      if (!row) return res.status(404).send("Not found");
      const mine = !!r || row.claimed_by === who;
      res.send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:18px -apple-system,system-ui,sans-serif;padding:24px;max-width:480px">' +
        (mine ? '<h2 style="margin:0 0 8px">It\'s yours: call ' + esc(row.name) + '</h2><p><a href="tel:' + esc(String(row.phone || "").replace(/[^\d+]/g, "")) + '" style="display:block;background:#0b6b3a;color:#fff;text-align:center;padding:16px;border-radius:12px;text-decoration:none;font-weight:600">Call ' + esc(row.phone) + '</a></p>' +
          (row.email ? '<p>Email: ' + esc(row.email) + '</p>' : '') + '<p>Role #' + esc(row.job_id) + '</p>'
        : '<h2 style="margin:0 0 8px">' + esc(row.claimed_by) + ' already has ' + esc(row.name) + '</h2><p>No action needed.</p>') +
        '<p><a href="/m#replies">Reply Desk</a></p></body>');
    } catch (e) { res.status(500).send(e.message); }
  });

  /** Something we sent, or Rachel wrote in LinkedIn herself: written down on the conversation. Costs LinkedIn nothing. */
  async function noteOurs(chatId, m) {
    await store.addOurs(db, chatId, OWNER_NAME, m.text, m.when);
    // Only when ours is the newest word. A late or repeated notice about an older message of ours must not hide their reply.
    return db.query("UPDATE reply_desk_threads SET last_sender=$2, last_text=$3, last_at=COALESCE($4::timestamptz,NOW()), column_key=CASE WHEN column_key='needs_you' THEN 'waiting' ELSE column_key END, updated_at=NOW() WHERE thread_id=$1 AND (last_at IS NULL OR $4::timestamptz IS NULL OR $4::timestamptz >= last_at)", [chatId, OWNER_NAME, String(m.text || "").slice(0, 500), m.when || null]);
  }

  async function handle(ev) {
    const chatId = ev.chatId;
    if (!chatId || inflight.has(chatId)) return false;
    inflight.add(chatId);
    let ok = true;
    try {
      await ready();
      let ctx = await context(chatId, ev);
      // Unipile reports our own sends too. Nothing to answer when the last word is ours.
      const lastAny = ctx.messages[ctx.messages.length - 1];
      if (!lastAny || lastAny.fromUs) return;
      // Same message twice (webhook retries): handle once.
      const seen = await db.getOne("SELECT 1 FROM reply_bot_metrics WHERE chat_id = $1 AND their_msg_at = $2", [chatId, lastAny.when ? new Date(lastAny.when).toISOString() : null]).catch(function () { return null; });
      const handled = !!(seen && lastAny.when);
      const lastThem = ctx.messages.filter(function (m) { return !m.fromUs; }).pop();
      const candidateText = ctx.messages.slice(-4).filter(function (m) { return !m.fromUs; }).map(function (m) { return m.text; }).join("\n");
      // Close the loop on the review list: they answered.
      const who = cleanName(ctx.name).split(/\s+/);
      await db.query("UPDATE sourcing_candidates SET msg_replied_at=COALESCE(msg_replied_at,NOW()), stage=CASE WHEN stage IN ('identified','reached_out') THEN 'talking' ELSE stage END, updated_at=NOW() WHERE msg_status='sent' AND (msg_chat_id=$1 OR (LOWER(SPLIT_PART(TRIM(first_name),' ',1))=LOWER($2) AND LOWER(SPLIT_PART(TRIM(last_name),',',1)) LIKE LOWER($3) || '%' AND LENGTH($3) > 1 AND msg_sent_at > NOW() - INTERVAL '60 days'))",
        [chatId, who[0] || "", who[who.length - 1] || ""]).catch(function (e) { console.error("[ReplyBot] mark replied: " + e.message); });
      // Personal inbox: only candidate conversations come into the tool.
      const box = inboxOf(chatId);
      const clientsEarly = deps.getClients ? await deps.getClients().catch(function () { return []; }) : [];
      ctx.clients = clientsEarly.map(function (c) { return c.name || c; });
      if (box === "personal" && !ctx.job) {
        if (handled) return;
        const pre = await askClaude(ctx);
        if (pre.isCandidateConversation === false) {
          await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,action,why) VALUES ($1,$2,$3,'skipped','personal inbox, not a candidate')", [chatId, ctx.name, candidateText]).catch(function () {});
          return;
        }
      }
      // Keep the Reply Desk board in sync with what Unipile sees. Someone on a job list, or a personal chat that
      // passed the check above, always shows, even if Bullhorn also has that name as a client contact.
      await store.upsertThread(db, { source: box === "recruiter" ? "recruiter" : "linkedin",
        threadId: chatId, name: ctx.name,
        messages: ctx.messages.map(function (m) { return { sender: m.fromUs ? OWNER_NAME : ctx.name, text: m.text, when: m.when }; }) },
        { ownerName: OWNER_NAME, autoReplyOn: MODE() === "auto", recruiting: !!ctx.job || box === "personal", stayClosed: /^Rachel marked not a target/.test(ctx.excluded || "") });
      if (resumes.current) await resumes.current.fromChat(chatId, ctx.name, ctx.messages).catch(function (e) { console.error("[ReplyBot] files: " + e.message); });
      if (handled) return;
      // Nothing is drafted or sent to someone marked DNU, in any mode. The conversation still shows, with the reason.
      let never;
      try { never = await dnuFor(db, await db.getOne("SELECT id, name, candidate_id, job_id, thread_id FROM reply_desk_threads WHERE thread_id = $1 ORDER BY id DESC LIMIT 1", [chatId]), ctx.name); }
      catch (e) { console.error("[ReplyBot] DNU check: " + e.message); return false; } // couldn't check: write nothing, try again on the next look
      if (never) { await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,action,why) VALUES ($1,$2,$3,'skipped',$4)", [chatId, ctx.name, candidateText, never.why]).catch(function () {}); return; }
      const clients = deps.getClients ? await deps.getClients().catch(function () { return []; }) : [];
      const t0 = Date.now();
      ctx.clients = clients.map(function (c) { return c.name || c; });
      const ai = await askClaude(ctx);
      const u = ai._usage || {};
      const metric = await db.getOne("INSERT INTO reply_bot_metrics (chat_id, received_at, their_msg_at, decided_at, ai_ms, input_tokens, output_tokens, model) VALUES ($1,$2,$3,NOW(),$4,$5,$6,$7) RETURNING id",
        [chatId, ev.receivedAt || new Date().toISOString(), lastThem && lastThem.when ? new Date(lastThem.when).toISOString() : null, Date.now() - t0, u.input_tokens || null, u.output_tokens || null, process.env.REPLY_BOT_MODEL || "claude-sonnet-5-5"]).catch(function () { return null; });
      let d = decide({ mode: MODE(), ai: ai, candidateText: candidateText, clients: clients, messages: ctx.messages, job: ctx.job, contact: ctx.contact, excluded: ctx.excluded });
      if (ctx.partial) { d.send = false; d.why.push(PARTIAL); } // she reads it first: we may not have seen everything
      if ((ctx.contact.email || ctx.contact.phone) && deps.agent && !ctx.excluded && ai.fit === "yes") {
        try {
          if (ctx.contact.email) { const w = await writeFollowUp("email", ctx, isUrgent(ctx.job)); await deps.agent.create({ kind: "email", name: ctx.name, chatId: chatId, jobId: ctx.job && ctx.job.id, to: ctx.contact.email, subject: w.subject, body: w.body }); }
          // One follow-up per person: the email when they gave one, a text only when a phone number is all we have.
          else if (ctx.contact.phone && !isUrgent(ctx.job)) { const w = await writeFollowUp("text", ctx, false); await deps.agent.create({ kind: "text", name: ctx.name, chatId: chatId, jobId: ctx.job && ctx.job.id, to: ctx.contact.phone, body: w.body }); }
        } catch (e) { console.error("[ReplyBot] follow-up task: " + e.message); }
      }
      if (ctx.contact.email || ctx.contact.phone) {
        await db.query("UPDATE reply_bot_log SET email = COALESCE(email,$2), phone = COALESCE(phone,$3), job_id = COALESCE(job_id,$4) WHERE chat_id = $1", [chatId, ctx.contact.email, ctx.contact.phone, ctx.job && ctx.job.id]);
      }
      if (d.callNow) {
        const already = await db.getOne("SELECT 1 FROM reply_bot_log WHERE chat_id = $1 AND action = 'call_alert'", [chatId]);
        if (!already) {
          const row = await db.getOne("INSERT INTO reply_bot_log (chat_id,name,candidate_text,action,why,phone,email,job_id) VALUES ($1,$2,$3,'call_alert','urgent role',$4,$5,$6) RETURNING id",
            [chatId, ctx.name, candidateText, ctx.contact.phone, ctx.contact.email, ctx.job.id]);
          ctx.callTime = ai.callTime || "";
          await callAlert(row.id, ctx, lastThem, false);
        }
      }
      if (d.send) {
        await sleep(MIN_DELAY_MS + Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS));
        ctx = await context(chatId, ev); // they may have written again, or Rachel answered herself
        const nowLast = ctx.messages[ctx.messages.length - 1];
        if (!nowLast || nowLast.fromUs || (lastThem && nowLast.id !== lastThem.id)) {
          await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'skipped',$5,$6)",
            [chatId, ctx.name, candidateText, ai.reply, nowLast && nowLast.fromUs ? "already answered" : "new message arrived; redrafting", ai.category]);
          if (nowLast && !nowLast.fromUs) { inflight.delete(chatId); return handle(ev); }
          return;
        }
        // They may have been marked DNU while we waited.
        if (await dnuFor(db, await db.getOne("SELECT id, name, candidate_id, job_id, thread_id FROM reply_desk_threads WHERE thread_id = $1 ORDER BY id DESC LIMIT 1", [chatId]), ctx.name)) return;
        const sent = await sendChat(chatId, ai.reply);
        await store.addOurs(db, chatId, OWNER_NAME, ai.reply).catch(function () {});
        const sentId = sent && (sent.message_id || sent.id || (sent.message && sent.message.id));
        if (sentId) await db.query("INSERT INTO reply_bot_sent (provider_message_id, chat_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [sentId, chatId]);
        if (metric) await db.query("UPDATE reply_bot_metrics SET sent_at = NOW(), action = 'sent' WHERE id = $1", [metric.id]).catch(function () {});
        await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'sent',$5,$6)",
          [chatId, ctx.name, candidateText, ai.reply, ai.why || "", ai.category]);
      } else {
        if (metric) await db.query("UPDATE reply_bot_metrics SET action = 'escalated' WHERE id = $1", [metric.id]).catch(function () {});
        await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'escalated',$5,$6)",
          [chatId, ctx.name, candidateText, ai.reply, d.why.join("; "), ai.category]);
        const base = process.env.BASE_URL || "https://dashboard.anuraconnect.com";
        await notifyRachel("Bella: " + ctx.name + " needs you",
          ctx.name + (ctx.job ? " (#" + ctx.job.id + " " + (ctx.job.title || "") + ")" : "") + " wrote:\n\"" + String(lastThem ? lastThem.text : "").slice(0, 400) + "\"\n\n" +
          "Why you: " + d.why.join("; ") + "\n\nBella's draft:\n" + (ai.reply || "(none)") + "\n\nReply Desk: " + base + "/m#replies");
      }
    } catch (e) {
      ok = false;
      console.error("[ReplyBot] " + e.message);
      if (!blocked(e)) notifyRachel("Bella: reply bot error", "Chat " + chatId + ": " + e.message).catch(function () {}); // at a limit, the next look picks it up
    } finally { inflight.delete(chatId); }
    return ok;
  }

  pull.current = pull.create({
    list: async function (inbox) { await ready(); return items(await uni("/" + UNI_ACC() + "/inboxes/" + inbox + "/chats?limit=" + perPage(inbox), undefined, 0)); },
    norm: normMsg, explain: unipileApi.explain,
    seen: { get: async function (id) { const r = await db.getOne("SELECT stamp FROM reply_desk_seen WHERE chat_id=$1", [id]); return r && r.stamp; },
      set: function (id, s) { return db.query("INSERT INTO reply_desk_seen (chat_id, stamp) VALUES ($1,$2) ON CONFLICT (chat_id) DO UPDATE SET stamp=EXCLUDED.stamp", [id, s]); } },
    ours: function (c, m) { return noteOurs(c.id, m); },
    // handle() stops early for plenty of good reasons; only false means it has to be tried again.
    theirs: async function (c, m) { return (await handle({ chatId: c.id, senderName: c.name || c.title || null, receivedAt: new Date().toISOString(), last: m })) !== false; },
    saveTime: function (t) { return db.query("INSERT INTO reply_desk_looks (id, looked_at) VALUES (1,$1) ON CONFLICT (id) DO UPDATE SET looked_at=EXCLUDED.looked_at", [t]); },
  });
  setInterval(function () { if (db.ready && uniOn() && MODE() !== "off" && pull.current.due()) pull.current.run().catch(function (e) { console.error("[Inbox] " + e.message); }); }, 60000).unref();

  // Public. Safe without a shared secret: we never trust the payload, only the chat id,
  // and re-read the thread from Unipile with our own key before doing anything.
  // UNIPILE_WEBHOOK_KEY, if set, is also required.
  let lastRaw = null;
  app.post("/api/unipile/webhook", function (req, res) {
    const key = process.env.UNIPILE_WEBHOOK_KEY;
    if (key && String(req.query.key || req.get("unipile-auth") || "") !== key) return res.status(401).json({ error: "bad key" });
    res.json({ ok: true }); // answer fast; work happens after
    lastRaw = { at: new Date().toISOString(), body: req.body };
    if (MODE() === "off" || !uniOn()) return;
    const ev = parseEvent(req.body);
    ev.receivedAt = new Date().toISOString();
    if (!ev.chatId || !/message/i.test(ev.event || "message")) return;
    if (ev.accountId && ev.accountId !== UNI_ACC()) return;
    // Unipile tells us about our own sends too. Opening the conversation for each one used up the day's conversation
    // reads (Dec 16-17, 2026: about 120 messages out, then replies couldn't be opened). The event says it's ours: note it, read nothing.
    if (ev.last && ev.last.fromUs) { ready().then(function () { return noteOurs(ev.chatId, ev.last); }).catch(function (e) { console.error("[ReplyBot] our send: " + e.message); }); return; }
    handle(ev);
  });

  // Signed-in checks: is Unipile reachable, what do chats look like, register the webhook.
  app.get("/api/reply-bot/probe", async function (req, res) {
    try {
      // LinkedIn splits chats by inbox (CLASSIC, RECRUITER_PRIMARY, ...).
      const inboxes = items(await uni("/" + UNI_ACC() + "/inboxes").catch(function (e) { return { items: [], error: e.message }; }));
      const inboxIds = inboxes.map(function (i) { return i.id || i.inbox_id || i.type; }).filter(Boolean);
      const want = String(req.query.inbox || inboxIds.find(function (i) { return /RECRUITER_PRIMARY/.test(i); }) || inboxIds.find(function (i) { return /RECRUITER/.test(i); }) || "RECRUITER_PRIMARY");
      const chats = items(await uni("/" + UNI_ACC() + "/inboxes/" + encodeURIComponent(want) + "/chats?limit=5"));
      const first = chats[0];
      let msgs = [];
      // Opening a conversation spends one of the day's conversation reads, which replies need: only when asked (?deep=1).
      if (first && req.query.deep) msgs = await chatMessages(first.id || first.chat_id);
      res.json({ ok: true, limits: unipileApi.limits(), account: UNI_ACC(), inboxes: inboxIds, inbox: want, chats: chats.map(function (c) { return { id: c.id, name: c.name || c.title, keys: Object.keys(c) }; }),
        sampleMessageKeys: msgs[0] ? Object.keys(msgs[0]) : [], sampleCount: msgs.length, lastWebhook: lastRaw });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });
  app.post("/api/reply-bot/register-webhook", async function (req, res) {
    try {
      const url = (process.env.BASE_URL || "https://dashboard.anuraconnect.com") + "/api/unipile/webhook";
      const existing = items(await uni("/webhooks/endpoints/").catch(function () { return {}; }));
      const found = existing.find(function (w) { return w.url === url; });
      if (found) return res.json({ ok: true, already: true, id: found.id });
      const r = await uni("/webhooks/endpoints/", { method: "POST", body: JSON.stringify({ url: url, trigger_events: ["message.new"], account_ids: [UNI_ACC()] }) });
      res.json({ ok: true, id: r.id, events: r.trigger_events }); // never echo the secret
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });
  // Dry run on one chat: draft + decision, nothing sent, nothing alerted.
  app.post("/api/reply-bot/dry-run", async function (req, res) {
    try {
      await ready();
      const chatId = req.body && req.body.chatId;
      if (!chatId) return res.status(400).json({ error: "chatId required" });
      const ctx = await context(chatId, { chatId: chatId });
      const candidateText = ctx.messages.slice(-4).filter(function (m) { return !m.fromUs; }).map(function (m) { return m.text; }).join("\n");
      const clients = deps.getClients ? await deps.getClients().catch(function () { return []; }) : [];
      ctx.clients = clients.map(function (c) { return c.name || c; });
      const ai = await askClaude(ctx);
      const d = decide({ mode: "auto", ai: ai, candidateText: candidateText, clients: clients, messages: ctx.messages, job: ctx.job, contact: ctx.contact, excluded: ctx.excluded });
      res.json({ name: ctx.name, job: ctx.job && { id: ctx.job.id, title: ctx.job.title, urgent: isUrgent(ctx.job) }, contact: ctx.contact,
        lastThem: (ctx.messages.filter(function (m) { return !m.fromUs; }).pop() || {}).text, excluded: ctx.excluded, ai: ai, wouldSend: d.send, why: d.why, callNow: d.callNow });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Numbers for the weekly review: cost, speed, accuracy. Sonnet-class pricing per million tokens is configurable.
  app.get("/api/reply-bot/review", async function (req, res) {
    try {
      await ready();
      const days = Math.min(90, Number(req.query.days) || 7);
      const m = await db.getOne(`SELECT COUNT(*)::int AS drafts, COUNT(*) FILTER (WHERE action='sent')::int AS sent,
          COUNT(*) FILTER (WHERE action='escalated')::int AS escalated,
          COALESCE(SUM(input_tokens),0)::bigint AS in_tok, COALESCE(SUM(output_tokens),0)::bigint AS out_tok,
          ROUND(AVG(ai_ms))::int AS avg_ai_ms,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (sent_at - COALESCE(their_msg_at, received_at))))::numeric)::int AS median_reply_s,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (received_at - their_msg_at)))::numeric)::int AS median_detect_s
        FROM reply_bot_metrics WHERE decided_at > NOW() - ($1 || ' days')::interval`, [String(days)]);
      const why = await db.getAll(`SELECT why, COUNT(*)::int AS n FROM reply_bot_log WHERE action='escalated' AND created_at > NOW() - ($1 || ' days')::interval GROUP BY why ORDER BY n DESC LIMIT 10`, [String(days)]);
      const calls = await db.getOne(`SELECT COUNT(*)::int AS alerts, COUNT(claimed_by)::int AS claimed,
          ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (claimed_at - created_at))/60)::numeric,1) AS median_claim_min
        FROM reply_bot_log WHERE action='call_alert' AND created_at > NOW() - ($1 || ' days')::interval`, [String(days)]);
      const inP = Number(process.env.REPLY_BOT_PRICE_IN || 3), outP = Number(process.env.REPLY_BOT_PRICE_OUT || 15);
      const aiCost = (Number(m.in_tok) * inP + Number(m.out_tok) * outP) / 1e6;
      res.json({ days: days, mode: MODE(), model: process.env.REPLY_BOT_MODEL || "claude-sonnet-5-5", replies: m, escalationReasons: why, urgentCalls: calls,
        cost: { aiUsd: Math.round(aiCost * 100) / 100, perDraftUsd: m.drafts ? Math.round(aiCost / m.drafts * 1000) / 1000 : 0, unipileUsdMonth: 55 } });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Reply Desk thread -> Unipile chat. Bot-made threads already use the chat id; older ones match by name.
  async function chatForThread(pk) {
    const t = await db.getOne("SELECT id, thread_id, name FROM reply_desk_threads WHERE id = $1", [pk]);
    if (!t) throw new Error("thread not found");
    if (/^(RECRUITER|CLASSIC)_/.test(t.thread_id || "")) return { chatId: t.thread_id, thread: t }; // Unipile's own id: don't spend a read checking it
    if (/^[A-Za-z0-9_-]{20,}$/.test(t.thread_id || "") && !/\//.test(t.thread_id)) {
      try { await uni("/" + UNI_ACC() + "/chats/" + encodeURIComponent(t.thread_id) + "/messages?limit=1"); return { chatId: t.thread_id, thread: t }; } catch (e) { if (blocked(e)) throw e; /* else not a Unipile id */ }
    }
    const want = nameKey(t.name);
    for (const inbox of ["RECRUITER_PRIMARY", "CLASSIC_PRIMARY", "CLASSIC_INMAIL", "RECRUITER_ARCHIVED", "CLASSIC_ARCHIVED"]) {
      let cursor = null;
      for (let page = 0; page < 6; page++) {
        const j = await uni("/" + UNI_ACC() + "/inboxes/" + inbox + "/chats?limit=" + perPage(inbox) + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")).catch(function (e) { if (blocked(e)) throw e; return {}; });
        const hit = items(j).find(function (c) { return nameKey(c.name || c.title) === want; });
        if (hit) {
          await db.query("UPDATE reply_desk_threads SET thread_id = $2 WHERE id = $1 AND thread_id <> $2", [pk, hit.id]).catch(function () {}); // next time: direct
          return { chatId: hit.id, thread: t };
        }
        cursor = j.cursor || j.next_cursor || (j.paging && j.paging.cursor);
        if (!cursor) break;
      }
    }
    throw new Error("Couldn't find " + cleanName(t.name) + " in your LinkedIn inboxes");
  }

  app.post("/api/reply-bot/draft", async function (req, res) {
    try {
      await ready();
      const pk = Number(req.body && req.body.threadPk);
      // Marked DNU (do not use) in Bullhorn: no reply is written, and LinkedIn isn't read for it. Checked first, so a draft written before they were marked is never shown again.
      const never = await dnuFor(db, await db.getOne("SELECT id, name, candidate_id, job_id, thread_id FROM reply_desk_threads WHERE id = $1", [pk]));
      if (never) return res.json({ chatId: never.chatId, inbox: inboxOf(never.chatId), dnu: true, draft: "", fit: "no", fitWhy: never.why, flags: [] });
      // Opening Today must not re-read LinkedIn: reuse the draft until they write again or Rachel asks for a rewrite.
      const stamp = draftStamp(await db.getOne("SELECT last_at, last_text FROM reply_desk_threads WHERE id = $1", [pk]));
      if (!(req.body && req.body.force)) {
        const kept = await db.getOne("SELECT payload FROM reply_desk_drafts WHERE thread_pk = $1 AND stamp = $2", [pk, stamp]).catch(function () { return null; });
        if (kept) return res.json(Object.assign({ cached: true }, kept.payload));
      }
      const f = await chatForThread(pk);
      const ctx = await context(f.chatId, { chatId: f.chatId, senderName: f.thread.name });
      const candidateText = ctx.messages.slice(-4).filter(function (m) { return !m.fromUs; }).map(function (m) { return m.text; }).join("\n");
      const clients = deps.getClients ? await deps.getClients().catch(function () { return []; }) : [];
      ctx.clients = clients.map(function (c) { return c.name || c; });
      const ai = await askClaude(ctx);
      const d = decide({ mode: "auto", ai: ai, candidateText: candidateText, clients: clients, messages: ctx.messages, job: ctx.job, contact: ctx.contact, excluded: ctx.excluded });
      await db.query("INSERT INTO reply_bot_log (chat_id,name,candidate_text,draft,action,why,category) VALUES ($1,$2,$3,$4,'drafted',$5,$6)", [f.chatId, ctx.name, candidateText, ai.reply, d.why.join("; "), ai.category]).catch(function () {});
      if (inboxOf(f.chatId) === "personal" && !ctx.job && ai.isCandidateConversation === false) {
        await db.query("UPDATE reply_desk_threads SET column_key='closed', reason='Personal inbox, not a candidate', updated_at=NOW() WHERE id=$1", [f.thread.id]).catch(function () {});
        return res.json({ chatId: f.chatId, closed: true, inbox: "personal", reason: "Personal inbox, not a candidate" });
      }
      const purl = await db.getOne("SELECT url FROM reply_bot_profiles WHERE chat_id = $1", [f.chatId]).catch(function () { return null; });
      const payload = { chatId: f.chatId, inbox: inboxOf(f.chatId), profileUrl: (purl && purl.url) || null, draft: ai.reply || "", fit: ctx.excluded ? "no" : ai.fit, fitWhy: ctx.excluded || ai.fitWhy || "", flags: d.why.filter(function (w) { return w !== "draft mode"; }), job: ctx.job && { id: ctx.job.id, title: ctx.job.title } };
      await db.query("INSERT INTO reply_desk_drafts (thread_pk, stamp, payload) VALUES ($1,$2,$3) ON CONFLICT (thread_pk) DO UPDATE SET stamp=EXCLUDED.stamp, payload=EXCLUDED.payload, created_at=NOW()", [pk, stamp, JSON.stringify(payload)]).catch(function () {});
      res.json(payload);
    } catch (e) { res.status(e.rateLimited ? 429 : 500).json({ error: blocked(e) ? "Bella can't read this thread: " + unipileApi.explain(e) : e.message }); }
  });

  // Rachel taps Send: her approved words go out from her seat. Logged as hers, not the bot's.
  app.post("/api/reply-bot/send", async function (req, res) {
    try {
      await ready();
      const b = req.body || {};
      const text = String(b.text || "").trim();
      if (!b.chatId || !text) return res.status(400).json({ error: "chatId and text required" });
      if (text.length > 1900) return res.status(400).json({ error: "Too long for LinkedIn" });
      // Never reach out to a DNU: stopped here too, whatever is on the screen. If we can't check, we don't send.
      let never;
      try { never = await dnuFor(db, await db.getOne("SELECT id, name, candidate_id, job_id, thread_id FROM reply_desk_threads WHERE thread_id = $1 ORDER BY id DESC LIMIT 1", [b.chatId]), b.name); }
      catch (e) { return res.status(503).json({ error: "Not sent: couldn't check Bullhorn for DNU. Try again in a minute." }); }
      if (never) return res.status(403).json({ error: "Not sent. " + never.why });
      await sendChat(b.chatId, text);
      await store.addOurs(db, b.chatId, OWNER_NAME, text).catch(function (e) { console.error("[ReplyBot] keep: " + e.message); });
      const u = deps.getUser ? deps.getUser(req) : null;
      await db.query("INSERT INTO reply_bot_log (chat_id,name,draft,action,why) VALUES ($1,$2,$3,'sent_by_rachel',$4)", [b.chatId, b.name || null, text, (u && (u.name || u.email)) || "dashboard"]).catch(function () {});
      if (b.threadPk) await db.query("UPDATE reply_desk_threads SET last_sender=$2, last_text=$3, last_at=NOW(), column_key='waiting', reason=NULL, updated_at=NOW() WHERE id=$1", [Number(b.threadPk), OWNER_NAME, text.slice(0, 500)]).catch(function () {});
      res.json({ ok: true });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  // Urgent calls nobody has claimed yet (last 24h) for the Today screen.
  app.get("/api/reply-bot/calls", async function (req, res) {
    try {
      await ready();
      res.json({ calls: await db.getAll("SELECT id, name, job_id, why, created_at FROM reply_bot_log WHERE action = 'call_alert' AND claimed_by IS NULL AND created_at > NOW() - INTERVAL '24 hours' ORDER BY created_at") });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Rachel taps "Not a target": never pursue this person again; close the thread.
  app.post("/api/reply-bot/not-target", async function (req, res) {
    try {
      await ready();
      const b = req.body || {};
      let chatId = b.chatId, name = b.name || null;
      if (!chatId && b.threadPk) { const f = await chatForThread(Number(b.threadPk)); chatId = f.chatId; name = name || f.thread.name; }
      if (!chatId) return res.status(400).json({ error: "chatId or threadPk required" });
      const u = deps.getUser ? deps.getUser(req) : null;
      await db.query("INSERT INTO bot_not_targets (chat_id, name, reason, by_user) VALUES ($1,$2,$3,$4) ON CONFLICT (chat_id) DO UPDATE SET reason=EXCLUDED.reason", [chatId, name, String(b.reason || "").slice(0, 300), (u && (u.name || u.email)) || req.agent || null]);
      if (b.reason) await db.query("INSERT INTO bot_feedback (chat_id, name, text, by_user) VALUES ($1,$2,$3,$4)", [chatId, name, "Not a target: " + String(b.reason).slice(0, 300), (u && (u.name || u.email)) || null]).catch(function () {});
      if (b.threadPk) await db.query("UPDATE reply_desk_threads SET column_key='closed', reason=$2, updated_at=NOW() WHERE id=$1", [Number(b.threadPk), "Not a target"]).catch(function () {});
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  // "Tell Bella": a correction from Rachel, used in every future draft.
  app.post("/api/reply-bot/feedback", async function (req, res) {
    try {
      await ready();
      const b = req.body || {};
      const text = String(b.text || "").trim().slice(0, 600);
      if (!text) return res.status(400).json({ error: "Tell Bella what to change" });
      const u = deps.getUser ? deps.getUser(req) : null;
      await db.query("INSERT INTO bot_feedback (chat_id, name, text, draft, by_user) VALUES ($1,$2,$3,$4,$5)", [b.chatId || null, b.name || null, text, b.draft || null, (u && (u.name || u.email)) || req.agent || null]);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get("/api/reply-bot/profile-check", async function (req, res) {
    try {
      await ready();
      const chatId = String(req.query.chatId || "");
      await db.query("DELETE FROM reply_bot_profiles WHERE chat_id = $1", [chatId]);
      const uid = await otherUserId(chatId);
      const text = await liveProfile(db, chatId);
      const row = await db.getOne("SELECT error FROM reply_bot_profiles WHERE chat_id = $1", [chatId]);
      res.json({ userId: uid, chars: text.length, start: text.slice(0, 400), error: row && row.error, credentialed: /credential/i.test(text) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // ---- Follow-up nudges: InMails with no reply after 3 business days get one bump, after Rachel approves ----
  function businessDaysAgo(n) { const d = new Date(); let k = 0; while (k < n) { d.setDate(d.getDate() - 1); const w = d.getDay(); if (w !== 0 && w !== 6) k++; } return d; }
  async function proposeNudges() {
    if (!deps.agent) return;
    await db.query("ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS msg_channel TEXT").catch(function () {});
    const rows = await db.getAll("SELECT sc.job_id, j.title, COUNT(*)::int n, array_agg(sc.id) ids FROM sourcing_candidates sc LEFT JOIN jobs j ON j.id=sc.job_id " +
      "WHERE sc.msg_status='sent' AND sc.msg_sent_at < $1 AND sc.msg_replied_at IS NULL AND sc.nudged_at IS NULL AND COALESCE(sc.msg_channel,'') <> 'email' AND COALESCE(sc.stage,'') NOT IN ('talking','screened','submitted') GROUP BY 1,2", [businessDaysAgo(3)]);
    for (const r of rows) {
      const exists = await db.getOne("SELECT id FROM agent_tasks WHERE kind='nudge' AND job_id=$1 AND status IN ('awaiting','pending','claimed')", [r.job_id]);
      if (exists || !r.n) continue;
      await deps.agent.create({ kind: "nudge", name: "#" + r.job_id + " " + (r.title || "") + ": " + r.n + " people who haven't replied", jobId: r.job_id, to: "job:" + r.job_id, subject: JSON.stringify(r.ids),
        body: "Hi {first}, just bumping this in case it got buried. If anyone in your Epic network comes to mind for this one, I'd love an intro. We offer a referral bonus as well." });
    }
  }
  async function sendNudges() {
    const t = await db.getOne("UPDATE agent_tasks SET status='claimed', claimed_at=NOW() WHERE id = (SELECT id FROM agent_tasks WHERE kind='nudge' AND status='pending' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *").catch(function () { return null; });
    if (!t) return;
    const ids = JSON.parse(t.subject || "[]");
    let sent = 0, skipped = 0, notFound = 0, unread = 0, dnu = 0;
    for (const id of ids) {
      const c = await db.getOne("SELECT id, candidate_id, first_name, last_name, msg_replied_at, nudged_at FROM sourcing_candidates WHERE id=$1", [id]);
      if (!c || c.msg_replied_at || c.nudged_at) { skipped++; continue; }
      // Never bump a DNU, including someone marked after the first message. Can't check = left alone.
      try { if (await dnc.check(db, { candidateId: c.candidate_id, firstName: c.first_name, lastName: c.last_name })) { dnu++; continue; } } catch (e) { unread++; continue; }
      const want = nameKey(c.first_name + " " + c.last_name);
      let chat = null;
      for (const inbox of ["RECRUITER_PRIMARY", "RECRUITER_AWAITING-REPLY", "RECRUITER_UNRESPONDED"]) {
        const list = items(await uni("/" + UNI_ACC() + "/inboxes/" + inbox + "/chats?limit=50").catch(function () { return {}; }));
        chat = list.find(function (x) { return nameKey(x.name || x.title) === want; });
        if (chat) break;
      }
      if (!chat) { notFound++; continue; }
      const msgs = await chatMessages(chat.id).catch(function () { return null; });
      if (!msgs) { unread++; continue; } // couldn't check for a reply, so don't bump them
      if (msgs.some(function (m) { return !m.fromUs; })) { await db.query("UPDATE sourcing_candidates SET msg_replied_at=NOW() WHERE id=$1", [id]); skipped++; continue; }
      await sendChat(chat.id, t.body.replace(/\{first\}/g, c.first_name || "there"));
      await db.query("UPDATE sourcing_candidates SET nudged_at=NOW() WHERE id=$1", [id]);
      sent++;
      await sleep(20000 + Math.random() * 25000); // human pace
    }
    await db.query("UPDATE agent_tasks SET status='done', done_at=NOW(), result=$2 WHERE id=$1", [t.id, "Nudged " + sent + ", skipped " + skipped + " (replied or already nudged), not found " + notFound + (unread ? ", couldn't check " + unread + " so left them alone" : "") + (dnu ? ", " + dnu + " marked DNU so not contacted" : "")]);
  }
  setInterval(function () { if (uniOn()) ready().then(proposeNudges).catch(function (e) { console.error("[Nudge] " + e.message); }); }, 6 * 3600 * 1000).unref();
  setTimeout(function () { if (uniOn()) ready().then(proposeNudges).catch(function () {}); }, 120000);
  let nudging = false;
  setInterval(function () { if (nudging || !uniOn()) return; nudging = true; sendNudges().catch(function (e) { console.error("[Nudge] " + e.message); }).then(function () { nudging = false; }); }, 120000).unref();

  app.get("/api/reply-bot/status", async function (req, res) {
    try {
      await ready();
      res.json({ mode: MODE(), unipile: uniOn(), limits: unipileApi.limits(), alerts: { email: !!process.env.REPLY_BOT_ALERT_EMAIL, sms: !!process.env.TWILIO_ACCOUNT_SID },
        recent: await db.getAll("SELECT name, action, why, category, draft, created_at FROM reply_bot_log ORDER BY id DESC LIMIT 30") });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
};

module.exports.guard = guard;
module.exports.draftStamp = draftStamp;
module.exports.decide = decide;
module.exports.botStreak = botStreak;
module.exports.extractContact = extractContact;
module.exports.isUrgent = isUrgent;
module.exports.parseEvent = parseEvent;
module.exports.dnuFor = dnuFor;
module.exports.cleanName = cleanName;
module.exports.nameKey = nameKey;
module.exports.inboxOf = inboxOf;
module.exports.parseAi = parseAi;
module.exports.normMsg = normMsg;
module.exports.withLatest = withLatest;
module.exports.userPrompt = userPrompt;
module.exports.systemPrompt = systemPrompt;
module.exports.isWebhookPath = function (p) { return p === "/api/unipile/webhook"; };
module.exports.systemPrompt = systemPrompt;
module.exports.userPrompt = userPrompt;
module.exports.jobFacts = jobFacts;
module.exports.declined = declined;
module.exports.noMeansNo = noMeansNo;
module.exports.noCertQuiz = noCertQuiz;
