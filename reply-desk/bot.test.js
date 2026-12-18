"use strict";
const test = require("node:test");
const assert = require("node:assert");
const bot = require("./bot");

const them = function (t) { return { fromUs: false, text: t }; };
const us = function (t, byBot) { return { fromUs: true, byBot: !!byBot, text: t }; };
const routine = { action: "send", reply: "Thanks Dana. Which Epic apps are you working in right now?", category: "screen", qualified: false, fit: "yes" };

test("routine reply is sent in auto mode", function () {
  const d = bot.decide({ mode: "auto", ai: routine, candidateText: "Hi, what is the role?", clients: [], messages: [us("hi"), them("Hi, what is the role?")] });
  assert.strictEqual(d.send, true);
  assert.deepStrictEqual(d.why, []);
  assert.strictEqual(d.callNow, false);
});

test("draft mode never sends", function () {
  const d = bot.decide({ mode: "draft", ai: routine, candidateText: "x", clients: [], messages: [them("x")] });
  assert.strictEqual(d.send, false);
});

test("pay and rate always go to Rachel", function () {
  for (const t of ["What's the rate?", "Is it W2 or 1099?", "I'm at $95/hr now", "what does it pay"]) {
    const d = bot.decide({ mode: "auto", ai: routine, candidateText: t, clients: [], messages: [them(t)] });
    assert.strictEqual(d.send, false, t);
    assert.ok(d.why.includes("pay or rate"), t);
  }
});

test("pay talk inside the draft is blocked too", function () {
  const ai = Object.assign({}, routine, { reply: "We do a 1/3 2/3 split of the bill rate." });
  assert.strictEqual(bot.decide({ mode: "auto", ai: ai, candidateText: "ok", clients: [], messages: [them("ok")] }).send, false);
});

test("qualified, stop requests, interviews and escalate all go to Rachel", function () {
  const cases = [
    [Object.assign({}, routine, { qualified: true }), "I have 8 years HB build"],
    [routine, "please remove me from your list"],
    [routine, "When would the interview be?"],
    [Object.assign({}, routine, { action: "escalate", why: "unsure" }), "hmm"],
  ];
  for (const [ai, t] of cases) assert.strictEqual(bot.decide({ mode: "auto", ai: ai, candidateText: t, clients: [], messages: [them(t)] }).send, false, t);
});

test("mentioning a current client blocks, short client names don't misfire", function () {
  const clients = [{ name: "ChristianaCare" }, { name: "UW" }];
  assert.strictEqual(bot.decide({ mode: "auto", ai: routine, candidateText: "I work at ChristianaCare now", clients, messages: [them("x")] }).send, false);
  assert.strictEqual(bot.decide({ mode: "auto", ai: routine, candidateText: "uw, sure, tell me more", clients, messages: [them("x")] }).send, true);
});

test("bot stops after 4 straight replies and never double-sends", function () {
  const long = [us("a", true), them("1"), us("b", true), them("2"), us("c", true), them("3"), us("d", true), them("4")];
  assert.strictEqual(bot.botStreak(long), 4);
  assert.strictEqual(bot.decide({ mode: "auto", ai: routine, candidateText: "4", clients: [], messages: long }).send, false);
  const rachelStepped = [us("a", true), them("1"), us("mine", false), them("2")];
  assert.strictEqual(bot.botStreak(rachelStepped), 0);
  assert.strictEqual(bot.decide({ mode: "auto", ai: routine, candidateText: "x", clients: [], messages: [them("x"), us("done")] }).send, false);
});

test("banned phrase is caught", function () {
  const ai = Object.assign({}, routine, { reply: "Happy to share more if the timing works for you." });
  assert.ok(bot.guard("ok", ai.reply, []).reasons.includes("banned phrase in draft"));
});

test("prompt carries job facts and thread", function () {
  const p = bot.userPrompt({ name: "Dana Lee", job: { id: 457, title: "HB Analyst", facts: "3-6 months, mostly remote" }, messages: [us("know anyone?"), them("me maybe")] });
  assert.ok(p.includes("#457 HB Analyst") && p.includes("mostly remote") && p.includes("THEM: me maybe"));
});

test("pulls email and cell from their messages, not ours", function () {
  const c = bot.extractContact([us("reach me at rachel@anuraconnect.com"), them("Sure! dana.lee@gmail.com or (608) 555-0142")]);
  assert.deepStrictEqual(c, { email: "dana.lee@gmail.com", phone: "(608) 555-0142" });
  assert.deepStrictEqual(bot.extractContact([them("call 608.555.0142")]), { email: null, phone: "608.555.0142" });
});

test("urgent or hot role: team call only after they say they can talk today", function () {
  const msgs = [them("608-555-0142")];
  assert.strictEqual(bot.decide({ mode: "auto", ai: routine, candidateText: "x", clients: [], messages: msgs, job: { id: 1, type: 1 }, contact: { phone: "608-555-0142" } }).callNow, false);
  const base = { mode: "auto", ai: Object.assign({}, routine, { availableToday: true }), candidateText: "608-555-0142", clients: [], messages: msgs, contact: { phone: "608-555-0142" } };
  assert.strictEqual(bot.decide(Object.assign({ job: { id: 1, type: 1 } }, base)).callNow, true);
  assert.strictEqual(bot.decide(Object.assign({ job: { id: 1, type: 2 } }, base)).callNow, true);
  assert.strictEqual(bot.decide(Object.assign({ job: { id: 1, type: 3 } }, base)).callNow, false);
  assert.strictEqual(bot.decide(Object.assign({}, base, { job: { id: 1, type: 1 }, contact: { email: "a@b.co" } })).callNow, false);
});

test("prompt tells Bella the urgency and what contact we have", function () {
  const p = bot.userPrompt({ name: "Dana", job: { id: 457, title: "HB Analyst", type: 1, facts: "x" }, contact: { phone: "608-555-0142" }, messages: [them("hi")] });
  assert.ok(p.includes("URGENT") && p.includes("cell 608-555-0142"));
  const q = bot.userPrompt({ name: "Dana", job: { id: 9, title: "PB", type: 3, facts: "x" }, contact: {}, messages: [them("hi")] });
  assert.ok(q.includes("ROLE URGENCY: normal") && q.includes("email none, cell none"));
});

test("webhook payloads from v1 and v2 both give a chat id", function () {
  assert.strictEqual(bot.parseEvent({ event: "message_received", chat_id: "c1", account_id: "acc_1", sender: { attendee_name: "Dana" } }).chatId, "c1");
  const v2 = bot.parseEvent({ event: "message.new", data: { chat_id: "c2", account_id: "acc_2", sender: { name: "Kevin" } } });
  assert.deepStrictEqual([v2.chatId, v2.accountId, v2.senderName], ["c2", "acc_2", "Kevin"]);
  assert.strictEqual(bot.parseEvent({}).chatId, null);
});

test("K98 the event itself says whether a message is ours, so our own sends never open the conversation", function () {
  const sent = bot.parseEvent({ object: "Message", provider: "linkedin", id: "m1", chat_id: "CLASSIC_2-abc", is_sender: true, text: "Hi Ann", timestamp: "2026-12-17T13:54:34.641Z", attachments: [] });
  assert.deepStrictEqual([sent.chatId, sent.last.fromUs, sent.last.text, sent.last.when], ["CLASSIC_2-abc", true, "Hi Ann", "2026-12-17T13:54:34.641Z"]);
  const got = bot.parseEvent({ object: "Message", chat_id: "c9", is_sender: false, text: "I'm interested", timestamp: "2026-12-17T14:00:00Z" });
  assert.deepStrictEqual([got.last.fromUs, got.last.text], [false, "I'm interested"]);
  assert.strictEqual(bot.parseEvent({ event: "message_received", chat_id: "c1" }).last, null, "an old-style event without the message is read the old way");
});

test("messages normalize from either API version", function () {
  assert.strictEqual(bot.normMsg({ id: "m", is_sender: 1, text: "hi", timestamp: "t" }).fromUs, true);
  assert.strictEqual(bot.normMsg({ id: "m", from_me: false, body: "yo" }).text, "yo");
});

test("referral bonus wording is not pay talk; real pay still is", function () {
  assert.strictEqual(bot.guard("not looking", "If anyone comes to mind, we do pay a referral bonus.", []).ok, true);
  assert.strictEqual(bot.guard("what's the referral bonus?", "Happy to share, we have a referral bonus.", []).ok, true);
  assert.strictEqual(bot.guard("what does it pay?", "ok", []).ok, false);
  assert.strictEqual(bot.guard("ok", "We pay $90/hr", []).ok, false);
});

test("names lose credentials and nicknames", function () {
  assert.strictEqual(bot.cleanName("Ursula Bonner, MBA PMP"), "Ursula Bonner");
  assert.strictEqual(bot.cleanName("Janay Bankhead, MPH"), "Janay Bankhead");
  assert.strictEqual(bot.cleanName("Robert (Bob) Smith"), "Robert Smith");
  assert.strictEqual(bot.cleanName("Dana Lee 🌟 RN"), "Dana Lee");
});

test("cut-off AI output is salvaged but never sent", function () {
  const a = bot.parseAi('{"action":"send","reply":"Thanks, Ursula. What\'s the best email","category":');
  assert.strictEqual(a.action, "escalate");
  assert.ok(a.reply.startsWith("Thanks, Ursula"));
  assert.strictEqual(bot.parseAi('x {"action":"send","reply":"hi"} y').reply, "hi");
});

test("fit gate: unclear goes to Rachel; a non-fit never gets asked for contact info", function () {
  const m = [them("I'd like to learn more")];
  const unclear = Object.assign({}, routine, { fit: "unclear", fitWhy: "HIM first, HB credential only" });
  const d1 = bot.decide({ mode: "auto", ai: unclear, candidateText: "x", clients: [], messages: m });
  assert.strictEqual(d1.send, false);
  assert.ok(d1.why.some(function (w) { return /fit unclear/.test(w); }));
  const badAsk = Object.assign({}, routine, { fit: "no", reply: "Thanks Janay! What's the best email and cell?" });
  assert.strictEqual(bot.decide({ mode: "auto", ai: badAsk, candidateText: "x", clients: [], messages: m }).send, false);
  const goodNo = Object.assign({}, routine, { fit: "no", reply: "Thanks Janay! Anyone in your Epic network with deep HB build come to mind?" });
  const calNo = Object.assign({}, routine, { fit: "no", reply: "Thanks! Grab a time on my calendly for future roles." });
  assert.strictEqual(bot.decide({ mode: "auto", ai: calNo, candidateText: "x", clients: [], messages: m }).send, false);
  // code exclusion overrides a model that said fit=yes
  const fooled = Object.assign({}, routine, { fit: "yes", reply: "Great! What's the best email and cell?" });
  assert.strictEqual(bot.decide({ mode: "auto", ai: fooled, candidateText: "x", clients: [], messages: m, excluded: "credentialed" }).send, false);
  assert.strictEqual(bot.decide({ mode: "auto", ai: goodNo, candidateText: "x", clients: [], messages: m }).send, true);
});

test("prompt carries the real client list and the referral-source rule", function () {
  const p = bot.userPrompt({ name: "Danae", job: { id: 457, title: "HB", type: 1, facts: "x" }, contact: {}, clients: ["ChristianaCare", "Temple Health"], messages: [them("try Stephanie Young")] });
  assert.ok(p.includes("CURRENT CLIENTS (complete list): ChristianaCare; Temple Health"));
});

test("name keys ignore initials, credentials and particles", function () {
  assert.strictEqual(bot.nameKey("Jason A. La Marca, MD"), bot.nameKey("Jason La Marca"));
  assert.strictEqual(bot.nameKey("Ursula Bonner, MBA PMP"), "ursula|bonner");
  assert.notStrictEqual(bot.nameKey("Jason Smith"), bot.nameKey("Jason La Marca"));
});

test("inbox label from the chat id", function () {
  assert.strictEqual(bot.inboxOf("RECRUITER_2-abc"), "recruiter");
  assert.strictEqual(bot.inboxOf("CLASSIC_2-abc"), "personal");
});

test("K59 a saved draft is reused until the conversation changes", function () {
  const t = { last_at: "2026-12-16T17:20:43.222Z", last_text: "What is the role?" };
  assert.strictEqual(bot.draftStamp(t), bot.draftStamp({ last_at: new Date(t.last_at), last_text: t.last_text }));
  assert.notStrictEqual(bot.draftStamp(t), bot.draftStamp(Object.assign({}, t, { last_text: "And the travel?" })));
  assert.notStrictEqual(bot.draftStamp(t), bot.draftStamp(Object.assign({}, t, { last_at: "2026-12-16T18:00:00Z" })));
});

test("K85 good but not free now: ask for a resume for the pipeline, never from trainers or people who said no to contracting", function () {
  const p = bot.systemPrompt();
  assert.match(p, /not free now -> [^\n]*send over a resume so we can add them to our pipeline/);
  assert.match(p, /Never ask a credentialed trainer[^\n]*said no to contracting altogether/); assert.ok(p.includes("resume_ask"));
});

test("K96 when a conversation can't be opened, their newest message is added to what we hold, once", function () {
  const held = [{ fromUs: true, text: "Hi Dana, does anyone in your network come to mind?", when: "2026-12-16T15:00:00Z" }];
  const last = { fromUs: false, text: "I might be interested myself. ", when: "2026-12-17T12:00:00Z" };
  const all = bot.withLatest(held, last);
  assert.deepStrictEqual(all.map(function (m) { return m.fromUs; }), [true, false]);
  assert.strictEqual(bot.withLatest(all, { fromUs: false, text: "I might be interested myself.", when: "2026-12-17T12:00:05Z" }).length, 2, "the same message isn't added twice");
  assert.strictEqual(bot.withLatest(all, { fromUs: false, text: "I might be interested myself.", when: "2026-12-18T12:00:00Z" }).length, 3, "the same words a day later are a new message");
  assert.strictEqual(bot.withLatest([], last).length, 1); assert.strictEqual(bot.withLatest(held, { text: "" }).length, 1);
});

test("K100 no reply for someone marked DNU: their own record, or anyone in Bullhorn with their name; a failed check is an error", async function () {
  // candidates: id -> {first_name, last_name, status}. listRow: their job-list entry, if any.
  const mk = (cands, listRow) => ({ query: async () => ({ rows: listRow ? [listRow] : [] }), getOne: async (q, v) => {
    if (/WHERE id = \$1/.test(q)) { const c = cands[v[0]]; return c ? Object.assign({ id: v[0] }, c) : null; }
    const id = Object.keys(cands).find(k => cands[k].first_name.toLowerCase() === v[0] && cands[k].last_name.toLowerCase().indexOf(v[1].replace(/%$/, "")) === 0 && /dnu|do not/i.test(cands[k].status));
    return id ? Object.assign({ id: Number(id) }, cands[id]) : null; } });
  const t = { id: 5, name: "Ryne Henderson", candidate_id: 77, job_id: 457, thread_id: "RECRUITER_x" }, ryne = (status) => ({ first_name: "Ryne", last_name: "Henderson", status: status });
  const own = await bot.dnuFor(mk({ 77: ryne("DNU") }), t);
  assert.deepStrictEqual([own.status, own.sure, own.chatId, own.why], ["DNU", true, "RECRUITER_x", "Marked DNU in Bullhorn. Don't pursue."]);
  assert.strictEqual(await bot.dnuFor(mk({ 77: ryne("Active") }), t), null);
  const unlinked = await bot.dnuFor(mk({ 88: ryne("DNU - per client") }), Object.assign({}, t, { candidate_id: null }));
  assert.deepStrictEqual([unlinked.sure, unlinked.id], [false, 88]); assert.match(unlinked.why, /Someone named Ryne Henderson is marked DNU - per client in Bullhorn \(#88\)\. Held/);
  const twin = await bot.dnuFor(mk({ 77: ryne("Active"), 88: ryne("Do Not Use") }), t); assert.strictEqual(twin.id, 88, "the conversation points at the wrong one of two same-name records");
  assert.strictEqual((await bot.dnuFor(mk({ 88: ryne("DNU") }), null, "Ryne Henderson, MBA")).id, 88, "no conversation row: the name from the screen is checked");
  assert.strictEqual(await bot.dnuFor(mk({}), null), null);
  await assert.rejects(bot.dnuFor({ query: async () => ({ rows: [] }), getOne: async () => { throw new Error("db down"); } }, t), /db down/);
});

test("K100 every way a reply can leave asks the DNU check first, and none of them swallow a failed check", function () {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "bot.js"), "utf8"), part = (a, b) => { const i = src.indexOf(a); return src.slice(i, src.indexOf(b, i)); };
  const draft = part('app.post("/api/reply-bot/draft"', 'app.post("/api/reply-bot/send"'), send = part('app.post("/api/reply-bot/send"', "app.get(\"/api/reply-bot/calls\""), nudge = part("async function sendNudges", "setInterval(function () { if (uniOn()) ready().then(proposeNudges)");
  assert.ok(draft.indexOf("await dnuFor(db,") < draft.indexOf("FROM reply_desk_drafts"), "before a saved draft is reused");
  assert.ok(send.indexOf("dnuFor(db,") > 0 && send.indexOf("dnuFor(db,") < send.indexOf("await sendChat("), "before a reply is sent"); assert.match(send, /catch \(e\) \{ return res\.status\(503\)/);
  assert.ok(nudge.indexOf("dnc.check(db,") > 0 && nudge.indexOf("dnc.check(db,") < nudge.indexOf("await sendChat("), "before a follow-up bump");
  assert.doesNotMatch(src.slice(src.indexOf("async function dnuFor"), src.indexOf("module.exports = function registerReplyBot")), /\.catch\(/, "dnuFor itself never turns an error into a yes");
});

test("K98 a late notice about our own message can't hide their newer reply; edits and reactions are read the old way", function () {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "bot.js"), "utf8");
  assert.match(src.slice(src.indexOf("async function noteOurs")), /WHERE thread_id=\$1 AND \(last_at IS NULL OR \$4::timestamptz IS NULL OR \$4::timestamptz >= last_at\)/);
  const m = { object: "Message", chat_id: "c", is_sender: true, text: "x", timestamp: "2026-12-17T13:54:34.641Z" };
  assert.strictEqual(bot.parseEvent(m).last.fromUs, true);
  for (const k of ["is_event", "is_edited", "is_deleted"]) assert.strictEqual(bot.parseEvent(Object.assign({}, m, { [k]: true })).last, null, k);
  assert.strictEqual(bot.parseEvent(Object.assign({}, m, { timestamp: undefined })).last, null);
});

test("K99 the scheduling link is the recruiting team's: drafts say the call is with our recruiting team, not with Rachel", function () {
  const p = bot.systemPrompt();
  assert.match(p, /grab a time with our recruiting team: https:\/\/calendly\.com\//); assert.match(p, /not with Rachel/);
});



test("K110 replies know the Epic applications, the real job facts and the resume", async function () {
  const p = bot.systemPrompt();
  assert.match(p, /Resolute HB \(Hospital Billing[^\n]*vs Resolute PB/);
  assert.match(p, /require MyChart build and configuration as the main work, not the certification/);
  assert.match(p, /When THEIR RESUME is below, it outranks both/);
  assert.match(p, /Role IS urgent and we have their email or cell -> do NOT send the link, ever/);
  assert.match(p, /Never say you don't have something the facts include/);
  const u = bot.userPrompt({ name: "Dana Lee", job: { id: 9, title: "HB Analyst", type: 1, facts: "Start: 2027-02-01" }, contact: {}, messages: [{ fromUs: false, text: "When does it start?" }], resume: "Epic PB analyst 2019-2023", profileText: "Epic Analyst PB/HB" });
  assert.ok(u.indexOf("THEIR RESUME") < u.indexOf("LIVE LINKEDIN PROFILE"));
  assert.match(u, /Start: 2027-02-01/);
  // Job facts: fields, internal notes and Bella's read; the client's name is never in them.
  const db = { getAll: async function () { return [{ action: "Client Call", comments_text: "Wants someone who can start Feb 1", date_added: Date.UTC(2026, 11, 17), commenting_person_name: "Peter" }]; },
    getOne: async function (q) { return /engine_settings/.test(q) ? { v: JSON.stringify({ mustHave: ["HB certified"], keyPoints: ["Post-live stabilization"] }) }
      : { id: 9, title: "HB Analyst", description: "<p>Internal</p>", public_description: "Copied posting", start_date: Date.UTC(2027, 1, 1, 12), on_site: "Remote", client_name: "ChristianaCare" }; } };
  const f = await bot.jobFacts(db, { job_id: 9 });
  assert.match(f, /Start: 2027-02-01/); assert.match(f, /Onsite or remote: Remote/); assert.match(f, /Wants someone who can start Feb 1/);
  assert.match(f, /Must-haves: HB certified/); assert.doesNotMatch(f, /ChristianaCare/);
});

test("K111 no means no: someone who answers the ask with a no gets a thank-you, never a pitch", function () {
  const us = { fromUs: true, text: "Does anyone in your Epic network come to mind?" };
  const no = function (t) { return bot.declined([us, { fromUs: false, text: t }]); };
  for (const t of ["Hi Rachel, no I don\u2019t know anyone.", "Not interested, thanks", "No thanks!", "Nobody comes to mind, sorry", "I can't think of anyone", "I'm not looking right now"]) assert.equal(no(t), true, t);
  for (const t of ["I might be interested myself", "No one comes to mind but what's the rate?", "Not sure, can you send more details?", "Yes, let me ask around", "I don't know anyone, but I'm available in March"]) assert.equal(no(t), false, t);
  assert.equal(bot.declined([us]), false);
  const ctx = { name: "Lynn S.", messages: [us, { fromUs: false, text: "Hi Rachel, no I don\u2019t know anyone." }] };
  const out = bot.noMeansNo({ action: "escalate", qualified: true, fit: "yes", category: "contact_ask", reply: "Thanks Lynn, I appreciate it. Your HB background looks like a strong match for this one, so I'd be happy to send you the details. What's the best email and cell to reach you?" }, ctx);
  assert.equal(out.reply, "Thanks Lynn, I appreciate you getting back to me!");
  assert.equal(out.category, "close"); assert.equal(out.qualified, false); assert.match(out.why, /They said no/);
  // A plain thank-you is left alone, and so is a draft to someone who did show interest.
  assert.equal(bot.noMeansNo({ reply: "Thank you, Lynn. Happy holidays!" }, ctx).reply, "Thank you, Lynn. Happy holidays!");
  const keen = { name: "Dana Lee", messages: [us, { fromUs: false, text: "I might be interested myself" }] };
  assert.match(bot.noMeansNo({ reply: "What's the best email and cell?" }, keen).reply, /email and cell/);
});

test("K111 a job that is covered or closed is never offered in a reply", function () {
  const u = bot.userPrompt({ name: "Dana Lee", job: { id: 457, title: "HB Analyst", type: 3, status: "Covered", facts: "x" }, contact: {}, messages: [{ fromUs: false, text: "Tell me more" }] });
  assert.match(u, /JOB STATUS: no longer open \(Covered\)\. Do not offer this role\./);
  assert.doesNotMatch(bot.userPrompt({ name: "D", job: { id: 1, title: "t", status: "Accepting Candidates", facts: "x" }, contact: {}, messages: [] }), /JOB STATUS/);
  assert.match(bot.systemPrompt(), /NO MEANS NO/);
  assert.match(bot.systemPrompt(), /'Resolute' alone[^\n]*could be HB or PB/);
});

test("K115 Bella never asks the certification question in a reply; she asks for a resume", function () {
  const p = bot.systemPrompt();
  assert.match(p, /NEVER ask whether they are Epic certified/); assert.doesNotMatch(p, /Quick question: are you Epic certified/);
  const ctx = { name: "Dana Lee", messages: [{ fromUs: true, text: "Anyone come to mind?" }, { fromUs: false, text: "I might be interested myself" }] };
  const a = bot.noCertQuiz({ fit: "unclear", category: "other", reply: "Thanks Dana, great to hear from you! Quick question: are you Epic certified in Cadence, Prelude and Referrals, or is Prelude a proficiency?" }, ctx);
  assert.equal(a.reply, "Thanks Dana, great to hear from you! Do you have a resume you could send my way?"); assert.equal(a.category, "resume_ask");
  for (const q of ["Quick question first: are you Epic certified in Resolute HB?", "Are you Epic certified, and if so, in which applications?", "Which Epic applications are you certified in?", "Do you hold an active Epic certification in MyChart?", "Is Prelude a certification or a proficiency for you?"])
    assert.doesNotMatch(bot.noCertQuiz({ fit: "unclear", reply: "Thanks Dana. " + q }, ctx).reply, /certif|proficien/i, q);
  // Already asking for a resume, or one is in hand: the question just goes.
  assert.equal(bot.noCertQuiz({ fit: "yes", reply: "Thanks Dana! Are you Epic certified in HB? Do you have a resume you could send my way?" }, ctx).reply, "Thanks Dana! Do you have a resume you could send my way?");
  assert.equal(bot.noCertQuiz({ fit: "unclear", reply: "Thanks Dana, got it. Are you Epic certified in HB?" }, Object.assign({ resume: "cv text" }, ctx)).reply, "Thanks Dana, got it.");
  // Not a fit: no resume ask is added. Telling them our rule is not a question and stays.
  assert.equal(bot.noCertQuiz({ fit: "no", reply: "Thanks Dana. Are you Epic certified?" }, ctx).reply, "Thanks Dana.");
  const close = "Thanks for letting me know, Dana. Unfortunately we only work with Epic-certified consultants, but I appreciate your time.";
  assert.equal(bot.noCertQuiz({ fit: "no", reply: close }, ctx).reply, close);
  // Twice in a row behaves the same (the pattern keeps no state).
  assert.match(bot.noCertQuiz({ fit: "unclear", reply: "Thanks! Are you Epic certified?" }, ctx).reply, /resume/);
  assert.match(bot.noCertQuiz({ fit: "unclear", reply: "Thanks! Are you Epic certified?" }, ctx).reply, /resume/);
});
