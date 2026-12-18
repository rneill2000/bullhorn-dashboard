/* Pipeline review — Rachel approves or skips each sourced person before any
   message is written. Shared by the desktop dashboard and the phone view (/m).
   Needs apiFetch() and showToast() from the host page. */
(function () {
  var S = { jobId: null, job: null, rows: [], el: null, open: {}, msg: null, last: null };

  function h(s) {
    return s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function day(ms) {
    if (!ms) return "";
    var d = new Date(+ms);
    return isNaN(d) ? "" : (d.getMonth() + 1) + "/" + d.getDate() + "/" + String(d.getFullYear()).slice(2);
  }
  function ago(v) {
    if (!v) return "";
    var days = Math.floor((Date.now() - new Date(v).getTime()) / 86400000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : days + " days ago";
  }

  var CACHE = {};
  var OV = {
    client: { cls: "bad", label: "Works at a current client", note: "We don't recruit from clients." },
    on_job: { cls: "bad", label: "Already on this job", note: "Someone is working them for this role. Skip." },
    team_touched: { cls: "warn", label: "Team has contacted them", note: "" },
    clear: { cls: "ok", label: "Clear", note: "No one on the team has contacted them." },
    unchecked: { cls: "grey", label: "Not checked yet", note: "Bella hasn't run the overlap check yet. Approve unlocks after she does." },
  };
  var EMP = {
    competitor_consultant: ["comp", "Competitor"],
    consultant: ["cons", "Consultant"],
    independent: ["cons", "Independent"],
    health_system_fte: ["fte", "Health system FTE"],
    other_fte: ["grey", "Full-time"],
    unknown: ["warn", "Ask"],
  };
  function where(em) {
    var l = em.label || "";
    if (em.type === "consultant") return /^Consultant at /.test(l) ? "at " + l.slice(14) : l.replace(/^Consultant( · )?/, "");
    if (em.type === "competitor_consultant") return em.employer || em.competitor || "";
    if (em.type === "independent") return "";
    return l.replace(/^Full-time at /, "");
  }
  var VERDICT = { strong: ["ok", "Strong"], maybe: ["warn", "Maybe"], no: ["bad", "Weak"], unknown: ["grey", "No resume"] };
  var RANK = { strong: 0, maybe: 1, unknown: 2, no: 3 };

  function blockedRow(c) { return !!(c.overlap && (c.overlap.status === "on_job" || c.overlap.status === "client")); }

  function sortRows(rows) {
    return rows.slice().sort(function (a, b) {
      var va = a.aiRead ? RANK[a.aiRead.verdict] : 2, vb = b.aiRead ? RANK[b.aiRead.verdict] : 2;
      return (va == null ? 2 : va) - (vb == null ? 2 : vb) || ((b.aiRead && b.aiRead.score) || 0) - ((a.aiRead && a.aiRead.score) || 0) || (a.name || "").localeCompare(b.name || "");
    });
  }
  function unchecked(c) { return !c.overlap || c.overlap.status === "unchecked"; }
  function queued(c) { return c.reviewStatus === "approved" && c.msgStatus === "approved"; }
  function going(c) { return c.msgStatus === "queued" || c.msgStatus === "sending"; }
  function knowsUs(c) { return !!c.candidateId || c.liDegree === 1; }
  /** Everyone falls in exactly one pile. "deck" is what still needs Rachel. */
  function pile(c) {
    if (c.msgStatus === "sent") return "sent";
    if (going(c)) return "going";
    if (c.msgStatus === "failed") return "failed";
    if (c.reviewStatus === "skipped" || blockedRow(c)) return "skipped";
    if (queued(c)) return "ready";
    return unchecked(c) ? "checking" : "deck";
  }
  function piles(rows) {
    var p = { deck: [], ready: [], going: [], failed: [], sent: [], checking: [], skipped: [] };
    sortRows(rows).forEach(function (c) { p[pile(c)].push(c); });
    return p;
  }

  function bullets(title, arr) {
    if (!arr || !arr.length) return "";
    return '<div class="rv-b"><b>' + title + "</b><ul>" + arr.map(function (x) { return "<li>" + h(x) + "</li>"; }).join("") + "</ul></div>";
  }
  function nameLink(c) {
    var url = c.publicLinkedinUrl || c.recruiterUrl || c.linkedinUrl;
    return url ? '<a href="' + h(url) + '" target="_blank" rel="noopener">' + h(c.name) + " ↗</a>" : h(c.name);
  }

  /** One person: who they are, where they've worked, anything to know first. Decide from this, without opening LinkedIn. */
  function card(c) {
    var r = c.aiRead || {}, ov = c.overlap || {}, maybeClient = ov.clientFlag === "maybe", url = c.publicLinkedinUrl || c.recruiterUrl || c.linkedinUrl;
    var x = '<article class="rv-card" id="rv-' + c.id + '"><div class="rv-head"><h2 class="rv-name">' + h(c.name) + "</h2>" + (url ? '<a class="rv-li" href="' + h(url) + '" target="_blank" rel="noopener">LinkedIn ↗</a>' : "") + "</div>";
    var sub = [c.title, c.company].filter(Boolean).join(", ");
    if (sub) x += '<div class="rv-sub">' + h(sub) + "</div>";
    var line = [facts(c)[0].text, c.location, c.availableMs && c.availableMs > Date.now() ? "Available " + day(c.availableMs) : ""].filter(Boolean);
    x += '<div class="rv-line' + (knowsUs(c) ? " known" : "") + '">' + line.map(h).join(" · ") + "</div>";
    x += '<div class="rv-bh' + (c.candidateId ? " in" : "") + '">' + (c.candidateId ? "<b>In Bullhorn</b>" + (c.bhStatus ? " · " + h(c.bhStatus) : "") + (window.RV_OPEN_RECORD ? ' <a href="#" onclick="RV_OPEN_RECORD(' + c.candidateId + ');return false">Open record</a>' : "") : "<b>" + facts(c)[1].text + "</b>") + "</div>";

    if (c.msgNote) x += '<div class="rv-ov warn"><b>Before sending</b><div>' + h(c.msgNote) + "</div></div>";
    x += contactBefore(c);
    var bio = String(r.summary || r.why || "").replace(/^Not fully read yet, so check their LinkedIn first\. */, "");
    if (bio) x += '<p class="rv-sum">' + h(bio) + "</p>";
    var jobs = (r.history || []).slice(0, 5);
    if (jobs.length) x += '<ol class="rv-jobs">' + jobs.map(function (j) { return "<li><span>" + h(j.from ? j.from + (j.to && j.to !== j.from ? "–" + j.to : "") : "") + "</span><div>" + h(j.title) + (j.company ? "<i>" + h(j.company) + (j.contract ? " · contract" : "") + "</i>" : "") + "</div></li>"; }).join("") + "</ol>";
    if (c.certs) x += '<div class="rv-cert"><b>Epic certified:</b> ' + h(c.certs) + "</div>";
    if ((r.concerns || []).length || (r.strengths || []).length) x += '<div class="rv-pts">' + bullets("Strengths", (r.strengths || []).slice(0, 3)) + bullets("Watch", (r.concerns || []).slice(0, 3)) + "</div>";

    // Someone whose message was written just for them: show it, since it isn't the job's message.
    if (c.msgDraft && c.msgDraft !== jobText(c)) x += '<label class="rv-lbl" for="rv-msg-' + c.id + '">Their message</label><textarea class="rv-ta" id="rv-msg-' + c.id + '" rows="' + Math.max(7, Math.ceil(c.msgDraft.length / 40) + (c.msgDraft.match(/\n/g) || []).length) + '">' + h(c.msgDraft) + "</textarea>";
    return x + "</article>";
  }
  /** The three things Rachel wants to know about anyone, wherever they're listed: how we're connected, in Bullhorn, reached out before. */
  function facts(c) {
    var st = (c.overlap || {}).status, why = ((c.overlap || {}).reasons || []).filter(function (t) { return !/current client/i.test(t); });
    return [
      { known: c.liDegree === 1, text: c.liDegree === 1 ? "Your 1st connection" : c.liDegree === 2 ? "2nd connection" : c.liDegree === 3 ? "3rd connection" : "Connection not checked" },
      { known: !!c.candidateId, text: c.candidateId ? "In Bullhorn" + (c.bhStatus ? " · " + c.bhStatus : "") : c.maybeBullhorn ? "Maybe in Bullhorn (same name)" : "Not in Bullhorn" },
      c.msgSentAt || c.msgStatus === "sent" ? { known: true, text: "Messaged for this job" + (c.msgSentAt ? " " + day(+new Date(c.msgSentAt)) : "") } :
      { warn: st === "team_touched" || st === "on_job" || (st === "clear" && !teamChecked(c)), text: st === "team_touched" || st === "on_job" ? "Reached out before" + (why[0] ? " · " + why[0] : "") : !st || st === "unchecked" ? "Outreach not checked yet" : c.maybeBullhorn ? "Reached out before: not sure" : teamChecked(c) ? why.filter(function (t) { return /Anura Recruiter/i.test(t); })[0] : "Anura Recruiter not checked yet" }
    ].concat(c.aiRead && c.aiRead.openToWork ? [{ known: true, text: c.aiRead.openStrong ? "Open to work · employed by a health system, so a real sign" : "Open to work on LinkedIn · a hint, not a promise" }] : []); // last: the first three are read by position
  }
  /** The team works in its own Recruiter account. Until someone has looked there, nobody can say "no one reached out". */
  function teamChecked(c) { return /Anura Recruiter/i.test(((c.overlap || {}).reasons || []).join(" ")); }
  function factLine(c) { return '<div class="rv-f3">' + facts(c).map(function (f) { return '<span class="' + (f.warn ? "warn" : f.known ? "known" : "") + '">' + h(f.text) + "</span>"; }).join("") + "</div>"; }
  /** On a reply: who they are and which job it's about, so she can answer without opening LinkedIn. */
  function about(p) {
    if (!p) return "";
    var a = p.aiRead || {}, bio = String(a.summary || "").replace(/^Not fully read yet, so check their LinkedIn first\. */, ""), jobs = (a.history || []).slice(0, 4);
    return '<div class="rv-about">' + ([p.title, p.company].filter(Boolean).length ? "<b>" + h([p.title, p.company].filter(Boolean).join(", ")) + "</b>" : "") +
      (p.jobId ? "<div>About: " + h((p.jobTitle || "job") + (p.client ? ", " + p.client : "")) + " (#" + h(p.jobId) + ")</div>" : "") +
      (p.location ? "<div>" + h(p.location) + "</div>" : "") + factLine(p) + (bio ? "<p>" + h(bio) + "</p>" : "") + (p.certs ? "<div><b>Epic certified:</b> " + h(p.certs) + "</div>" : "") +
      (jobs.length ? '<ol class="rv-jobs">' + jobs.map(function (j) { return "<li><span>" + h(j.from ? j.from + (j.to && j.to !== j.from ? "–" + j.to : "") : "") + "</span><div>" + h(j.title) + (j.company ? "<i>" + h(j.company) + (j.contract ? " · contract" : "") + "</i>" : "") + "</div></li>"; }).join("") + "</ol>" : "") + "</div>";
  }
  /** "Has anyone reached out before?" Always answered, with who and when, or where we looked and found nothing. */
  function contactBefore(c) {
    var ov = c.overlap || {}, why = (ov.reasons || []).slice(), client = why.filter(function (t) { return /current client/i.test(t); });
    why = why.filter(function (t) { return client.indexOf(t) < 0; });
    var x = ov.clientFlag === "maybe" ? '<div class="rv-ov warn"><b>Could be a current client</b>' + client.map(function (t) { return "<div>" + h(t) + "</div>"; }).join("") + "</div>" : "";
    if (ov.status === "team_touched" || ov.status === "on_job") return x + '<div class="rv-ov warn"><b>Reached out before: yes</b>' + why.slice(0, 4).map(function (t) { return "<div>" + h(t) + "</div>"; }).join("") + "</div>";
    return x + '<div class="rv-ov ' + (c.maybeBullhorn || !teamChecked(c) ? "warn" : "grey") + '"><b>' + (c.maybeBullhorn ? "Reached out before: not sure" : teamChecked(c) ? "Reached out before: no" : "Reached out before: not fully checked") + "</b><div>" +
      (c.maybeBullhorn ? "Someone with this name is in Bullhorn. Check if it's the same person." : why.length ? h(why.slice(0, 2).join(" ")) : "Nothing in Bullhorn or Bella's messages. The team's Anura Recruiter hasn't been checked for them yet.") + "</div></div>";
  }
  /** The two buttons for the person on screen. Always in the same place. */
  function actions(c) {
    var who = h(c.firstName ? String(c.firstName).split(" ")[0] : "them"), ok = c.msgDraft || S.msg;
    return '<div class="rv-bar"><button class="rv-btn" onclick="RV.skip(' + c.id + ')">Skip</button>' +
      (c.overlap && c.overlap.clientFlag === "maybe" ? '<button class="rv-btn go" onclick="RV.clientOk(' + c.id + ')">Not a client</button>'
        : '<button class="rv-btn go" onclick="RV.yes(' + c.id + ')"' + (ok ? "" : " disabled") + ">" + (ok ? "Message " + who : "Loading the message…") + "</button>") + "</div>";
  }
  /** What the job's message says once this person's name is in it (same rule as the server). */
  function jobText(c) { return S.msg ? String(knowsUs(c) ? S.msg.known : S.msg.fresh).replace(/\{\s*first[ _]?name\s*\}/gi, String(c.firstName || "").split(" ")[0]) : null; }

  /** Bullhorn stores HTML. Keep the line breaks and bullets, drop every tag; the caller escapes the result. */
  function plain(html) {
    return String(html || "").replace(/<\s*li[^>]*>/gi, "\n• ").replace(/<\s*(br|\/p|\/div|\/li|\/h\d|\/ul|\/ol)\s*\/?[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;|&rsquo;/gi, "'").replace(/&amp;/gi, "&")
      .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  /** The full job description, one tap away while reviewing. Says so when the public posting is different. */
  /** What Bella took from the job: her must-haves and key points, so a miss is easy to spot and fix. */
  function bellaRead() {
    var r = S.read;
    if (!r || (!(r.mustHave || []).length && !(r.keyPoints || []).length)) return '<p class="rv-hint">Bella hasn\'t read this job yet. She reads it when she next searches.</p>';
    var list = function (t, l) { return (l || []).length ? '<h3 class="rv-lh">' + t + "</h3><ul class=\"rv-read\">" + l.map(function (x) { return "<li>" + h(x) + "</li>"; }).join("") + "</ul>" : ""; };
    var when = r.at && !isNaN(Date.parse(r.at)) ? "Read " + new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ". " : "";
    var changed = S.readStale ? '<p class="rv-hint" style="color:#92400e;font-weight:600">The job or its notes changed after she read it. She reads it again at the start of her next search.</p>' : "";
    var src = when + (r.notesRead == null ? "She couldn't read the team's notes on this job, only the description." : r.notesRead === 0 ? "From the description. No team notes are filed on this job in Bullhorn." : "From the description and " + r.notesRead + " team note" + (r.notesRead === 1 ? "" : "s") + " on this job.");
    return list("Must-haves Bella is holding people to", r.mustHave) + list("What matters on this job", r.keyPoints) +
      changed + '<p class="rv-hint">' + h(src) + ' <button class="rv-btn small" onclick="RV.sheet(\'tell\')">Something missing or wrong? Tell Bella</button></p>';
  }
  function jobDescription(j) {
    var inside = plain(j.description), pub = plain(j.publicDescription);
    if (!inside && !pub) return "";
    var body = h(inside || pub);
    if (inside && pub && inside !== pub) body += '<div class="rv-jdalt"><b>The public posting says something different:</b>\n' + h(pub) + "</div>";
    return '<details class="rv-jd"' + (S.jdOpen ? " open" : "") + ' ontoggle="RV.jd(this.open)"><summary>Job description</summary><div>' + body + "</div></details>";
  }

  /** The job's one message. Rachel reads it once; each person gets it with their own first name. */
  function jobMessage() {
    if (!S.msg) return '<div class="rv-empty">Loading…</div>';
    var m = S.msg, box = function (k, label) { return '<label class="rv-lbl" for="rv-jm-' + k + '">' + label + '</label><textarea class="rv-ta" id="rv-jm-' + k + '" rows="10">' + h(m[k]) + "</textarea>"; };
    return '<p class="rv-hint">{firstName} becomes each person\'s first name.</p><label class="rv-lbl" for="rv-jm-subject">Subject</label><input class="rv-in" id="rv-jm-subject" value="' + h(m.subject) + '">' +
      box("known", "People who know us") + box("fresh", "People who are new to us") + '<button class="rv-btn go wide" onclick="RV.saveJobMsg()">Save</button>';
  }
  /** In Bullhorn but no LinkedIn link: the same words can go by email instead. */
  function canEmail(c) { return c.msgStatus === "failed" && !!c.candidateId && /^No LinkedIn link/i.test(c.msgNote || ""); }
  function list(title, rows, line, undo) {
    if (!rows.length) return "";
    return '<h3 class="rv-lh">' + title + " <span>" + rows.length + "</span></h3>" + rows.map(function (c) {
      return '<div class="rv-row"><div><div class="rv-rn">' + nameLink(c) + '</div><div class="rv-sub">' + h(line(c)) + "</div>" + factLine(c) + "</div>" +
        (canEmail(c) ? '<button class="rv-btn small go" onclick="RV.emailInstead(' + c.id + ',this)">Email instead</button>' : "") + (undo && !blockedRow(c) ? '<button class="rv-btn small" onclick="RV.back(' + c.id + ')">' + undo + "</button>" : "") + "</div>";
    }).join("");
  }
  function everyone(p) {
    var job = function (c) { return [c.title, c.company].filter(Boolean).join(", "); };
    return list("Ready to send", p.ready, job, "Undo") + list("Didn't send", p.failed, function (c) { return c.msgNote || "Try again"; }, "Undo") + list("Sending", p.going, job) + list("Sent", p.sent, function (c) { return "Sent " + ago(c.msgSentAt); }) +
      list("Still to review", p.deck, job) + list("Waiting on the team check", p.checking, job) + list("Skipped", p.skipped, function (c) { return blockedRow(c) ? OV[c.overlap.status].label : [c.title, c.reviewNote].filter(Boolean).join(" · "); }, "Bring back") || '<div class="rv-empty">No one here yet.</div>';
  }

  /** Every message about to go out: to whom, how, and the exact words. Nothing is sent that wasn't on this screen. */
  function outbox(list) {
    if (!list.length) return '<div class="rv-empty">Nothing waiting to send.</div>';
    return list.map(function (c) {
      var text = c.msgDraft || jobText(c) || "";
      return '<section class="rv-out"><div class="rv-rn">' + nameLink(c) + '</div><div class="rv-sub">' + h([c.title, c.company].filter(Boolean).join(", ")) + "</div>" + factLine(c) +
        '<div class="rv-how">' + (c.liDegree === 1 ? "LinkedIn message from you" : "Recruiter InMail · Subject: " + h(c.msgSubject || (S.msg && S.msg.subject) || "Epic contract role")) + "</div>" +
        '<textarea class="rv-ta" id="rv-out-' + c.id + '" aria-label="Message to ' + h(c.name) + '" rows="' + Math.max(6, Math.ceil(text.length / 42) + (text.match(/\n/g) || []).length) + '">' + h(text) + "</textarea>" +
        '<button class="rv-btn small" onclick="RV.back(' + c.id + ')">Don\'t send</button></section>';
    }).join("") + '<button class="rv-btn go wide rv-sendnow" onclick="RV.send()"' + (S.sendTap ? " disabled" : "") + ">" + (S.sendTap ? "Starting…" : list.length === 1 ? "Send to " + h(String(list[0].firstName || "them").split(" ")[0]) : "Send all " + list.length) + "</button>";
  }
  /** The one thing to do about messages, right at the top. */
  function sendBar(p) {
    var n = p.ready.length, x = "";
    if (p.going.length) {
      var w = S.waiting && S.waiting.until && new Date(S.waiting.until) > new Date() ? S.waiting : null;
      x = '<div class="rv-send on"><div><b>' + (w ? "Paused: " + h(w.why) : "Sending " + p.going.length + (p.going.length === 1 ? " message" : " messages") + "…") + "</b><span>" + (w ? "Goes on by itself around " + new Date(w.until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) + "." : "Spaced out so it looks natural. You can keep reviewing.") + '</span></div><button class="rv-btn small" onclick="RV.stop()">Stop</button></div>';
    } else if (n) {
      x = '<div class="rv-send"><div><b>' + n + (n === 1 ? " message" : " messages") + " ready</b><span>" + h(p.ready.slice(0, 3).map(function (c) { return c.firstName; }).join(", ") + (n > 3 ? " and " + (n - 3) + " more" : "")) + '</span></div><button class="rv-btn go" onclick="RV.sheet(\'send\')">Read and send</button></div>';
    }
    if (p.failed.length) x += '<button class="rv-fail" onclick="RV.sheet(\'all\')">' + p.failed.length + (p.failed.length === 1 ? " message" : " messages") + " didn't send. See why ›</button>";
    return x;
  }

  function draw() {
    if (!S.el) return;
    var p = piles(S.rows), j = S.job || {}, c = p.deck[0], done = S.rows.length - p.deck.length - p.checking.length, all = done + p.deck.length;
    var x = '<div class="rv' + (typeof window.openReview === "function" ? " rv-page" : "") + '"><div class="rv-top"><div class="rv-job">' + h(j.title || "Job " + S.jobId) + '</div><div class="rv-jobsub">' + h(j.client || "") + (p.deck.length ? " · <b>" + p.deck.length + " to review</b>" : "") + "</div>" +
      (all ? '<div class="rv-prog" role="img" aria-label="' + done + " of " + all + ' reviewed"><i style="width:' + Math.round(100 * done / all) + '%"></i></div>' : "") + "</div>";
    x += '<nav class="rv-nav"><button onclick="RV.sheet(\'tell\')">Not right?</button><button onclick="RV.sheet(\'job\')">Job</button><button onclick="RV.sheet(\'msg\')">Edit message</button><button onclick="RV.sheet(\'all\')">Everyone</button></nav>';
    x += sendBar(p);
    if (S.last) x += '<div class="rv-last"><div>' + h(S.last.text) + '</div><button class="rv-btn small" onclick="RV.back(' + S.last.id + ')">Undo</button></div>';
    if (S.last && S.last.skipped) x += '<div class="rv-why"><span>Why?</span>' + WHY.map(function (w, i) { return '<button' + (S.last.why === w ? ' class="on"' : "") + ' onclick="RV.why(' + S.last.id + "," + i + ')">' + w + "</button>"; }).join("") + "</div>";
    if (c) x += card(c) + actions(c);
    else x += '<div class="rv-done2"><div class="rv-tick">✓</div><b>' + (S.rows.length ? "You've been through everyone" : "No one here yet") + "</b>" +
      (working() ? "<p>" + h((S.step || "Bella is searching") + "…") + "</p>" : '<button class="rv-btn go wide" onclick="RV.more25()">Find more people</button>') +
      (S.next ? '<button class="rv-btn wide" onclick="openReview(' + S.next.jobId + ')">Next job: ' + h(S.next.title) + " (" + S.next.pending + ")</button>" : "") + "</div>";
    if (c && working()) x += '<p class="rv-find-st" style="text-align:center">' + h((S.step || "Bella is searching") + "…") + "</p>";
    S.el.innerHTML = x + sheetHtml(p, j) + "</div>";
    if (!c && !S.next && S.next !== false) findNext();
    if (c) swipe(document.getElementById("rv-" + c.id), c);
    document.body.style.overflow = S.sheet ? "hidden" : "";
  }
  function sheetHtml(p, j) {
    if (!S.sheet) return "";
    var T = { tell: "What should Bella change?", job: "Job description", msg: "The message they get", all: "Everyone on this list", send: "Read before sending" };
    var body = S.sheet === "tell" ? tellBella() : S.sheet === "msg" ? jobMessage() : S.sheet === "all" ? everyone(p) : S.sheet === "send" ? outbox(p.ready) : bellaRead() + '<div class="rv-jdtext">' + (jobDescription(j) || "No description on file.") + "</div>";
    return '<div class="rv-shade" onclick="if(event.target===this)RV.sheet(null)"><section class="rv-sheet" role="dialog" aria-modal="true" aria-label="' + T[S.sheet] + '"><header><h2>' + T[S.sheet] + '</h2><button class="rv-btn small" onclick="RV.sheet(null)">Close</button></header><div class="rv-body" id="rv-body">' + body + "</div></section></div>";
  }

  var WHY = ["Works for a client", "Not enough experience", "Wrong Epic area", "Wrong kind of role", "Too senior", "Already talking to them"];

  /** One box for "these aren't right" and "find more". Her notes for this job stay listed until she removes them. */
  function tellBella() {
    var r = S.req || [], now = r.find(function (q) { return q.status === "running"; }) || r.find(function (q) { return q.status === "queued"; }) || r[0];
    var line = !now ? "" : now.status === "running" ? (S.step || "Searching now") + "…" : now.status === "queued" ? "Search is next in line." : reqLine(now);
    var notes = r.filter(function (q) { return q.mustHaves; }).slice(0, 8);
    return '<textarea class="rv-ta" id="rv-tell" aria-label="What should Bella change?" rows="3" placeholder="e.g. These are too clinical. I need people who ran revenue cycle projects."></textarea>' +
      '<p class="rv-hint">She takes off the ones that don\'t fit, searches again and remembers it for this job.</p>' +
      '<button class="rv-btn go wide" onclick="RV.tell()"' + (S.telling ? " disabled" : "") + ">" + (S.telling ? "Updating the list…" : "Fix this list") + "</button>" +
      '<button class="rv-btn wide" onclick="RV.more25()"' + (now && /queued|running/.test(now.status) ? " disabled" : "") + ">Just find more people</button>" +
      (line ? '<p class="rv-hint">' + h(line) + "</p>" : "") +
      (notes.length ? '<h3 class="rv-lh">What she already knows</h3>' + notes.map(function (q) { return '<div class="rv-row"><div>' + h(q.mustHaves) + '</div><button class="rv-btn small" onclick="RV.forget(' + q.id + ')">Remove</button></div>'; }).join("") : "");
  }
  function working() { return (S.req || []).some(function (q) { return q.status === "queued" || q.status === "running"; }); }
  /** While messages go out, show each one land. */
  function watchSend() {
    var job = S.jobId; clearTimeout(S.sendTimer);
    if (!S.rows.some(going)) return;
    S.sendTimer = setTimeout(function () {
      if (S.jobId !== job || !S.el || !S.el.isConnected) return;
      apiFetch("sourcing/" + job + "/sending").then(function (r) {
        if (S.jobId !== job) return;
        var was = JSON.stringify(S.rows.map(function (c) { return c.msgStatus; })) + JSON.stringify(S.waiting || 0), by = {};
        (r.people || []).forEach(function (q) { by[q.id] = q; });
        S.waiting = r.waiting;
        S.rows.forEach(function (c) { var q = by[c.id]; if (q && (going(c) || q.msg_status !== "queued")) { c.msgStatus = q.msg_status; c.msgNote = q.msg_note || ""; c.msgSentAt = q.msg_sent_at; } });
        if (was !== JSON.stringify(S.rows.map(function (c) { return c.msgStatus; })) + JSON.stringify(S.waiting || 0)) { redraw(); if (S.onChange) S.onChange(); }
        if (!S.rows.some(going) && typeof showToast === "function") showToast("All done sending");
        watchSend();
      }).catch(function () { watchSend(); });
    }, 4000);
  }
  /** While Bella searches: show the step she's on, then bring new people in without a refresh. */
  function follow() {
    var job = S.jobId; clearTimeout(S.timer);
    return Promise.all([apiFetch("sourcing-requests", { jobId: job }), apiFetch("sourcing-engine/progress").catch(function () { return { jobs: [] }; }), apiFetch("sourcing/" + job + "/read").catch(function () { return {}; })]).then(function (r) {
      if (S.jobId !== job) return;
      var was = working(), mine = (r[1].jobs || []).find(function (b) { return b.jobId === job && b.status === "running"; }), pr = mine && mine.progress;
      S.read = (r[2] && r[2].read) || null; S.readStale = !!(r[2] && r[2].stale);
      S.req = r[0].data || []; S.step = pr ? pr.step + (pr.total ? " · " + pr.done + " of " + pr.total : "") : "";
      if (working()) S.timer = setTimeout(function () { if (S.jobId === job && S.el && S.el.isConnected) follow(); }, 8000);
      if (was && !working()) return refresh();
      redraw();
    }).catch(function () {});
  }
  function refresh() {
    var job = S.jobId, had = {}; S.rows.forEach(function (c) { had[c.id] = 1; });
    return apiFetch("sourcing/" + job).then(function (r) {
      if (S.jobId !== job) return;
      var rows = r.data || [], n = rows.filter(function (c) { return !had[c.id] && pile(c) === "deck"; }).length;
      S.rows.splice.apply(S.rows, [0, S.rows.length].concat(rows)); // same array: the desktop board shares it
      redraw(); if (S.onChange) S.onChange();
      if (n && typeof showToast === "function") showToast(n + (n === 1 ? " new person" : " new people") + " to look at");
    });
  }
  function findNext() {
    if (typeof window.openReview !== "function") return;
    var job = S.jobId; S.next = false;
    RV.summary().then(function (l) { if (S.jobId !== job) return; S.next = l.filter(function (j) { return j.jobId !== job && j.pending > 0; })[0] || false; if (S.next) redraw(); }).catch(function () {});
  }

  /** Phone: drag the card right for yes, left for skip. The buttons do the same thing. */
  function swipe(el, c) {
    if (!el || !el.addEventListener || (c.overlap && c.overlap.clientFlag === "maybe")) return;
    var x0 = null, y0, dx = 0, side = false;
    el.addEventListener("touchstart", function (e) { if (e.touches.length > 1 || (e.target.closest && e.target.closest("textarea,input,a,button,summary"))) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; side = false; el.style.transition = "none"; }, { passive: true });
    el.addEventListener("touchmove", function (e) {
      if (x0 === null) return;
      dx = e.touches[0].clientX - x0; var dy = e.touches[0].clientY - y0;
      if (!side) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { x0 = null; dx = 0; return; } if (Math.abs(dx) < 12) return; side = true; }
      el.style.transform = "translateX(" + dx + "px) rotate(" + dx / 40 + "deg)";
      el.setAttribute("data-go", dx > 110 ? "yes" : dx < -110 ? "skip" : "");
    }, { passive: true });
    var end = function (e) {
      if (x0 === null) return;
      var go = e.type === "touchend" && side && (dx > 110 ? "yes" : dx < -110 ? "skip" : ""); x0 = null;
      el.style.transition = ""; el.setAttribute("data-go", "");
      if (go === "yes" && !c.msgDraft && !S.msg) go = "";
      if (!go) { el.style.transform = ""; return; }
      leave(c.id, go);
    };
    el.addEventListener("touchend", end); el.addEventListener("touchcancel", end);
  }
  /** Slide the card off, then save. Nothing waits on the animation if motion is turned off. */
  function leave(id, go) {
    var el = document.getElementById("rv-" + id), still = window.matchMedia && window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    if (S.leaving) return;
    if (!el || still) { act(id, go); return; }
    S.leaving = true; el.style.transform = "translateX(" + (go === "yes" ? "" : "-") + "110%)"; el.style.opacity = "0";
    setTimeout(function () { S.leaving = false; act(id, go); }, 170);
  }
  function act(id, go) {
    var c = byId(id); if (!c) return;
    if (go === "skip") { decide(c, { reviewStatus: "skipped" }, "Skipped " + c.name + "."); return; }
    var change = { reviewStatus: "approved", msgStatus: "approved" }, ta = document.getElementById("rv-msg-" + id);
    if (ta && ta.value !== c.msgDraft) change.msgDraft = ta.value;
    decide(c, change, c.name + " is ready to message.");
  }
  // Desktop: right arrow = yes, left arrow = skip, unless she's typing or something else is open.
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && S.sheet) { RV.sheet(null); return; }
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !S.el || !S.el.isConnected || !S.el.offsetParent) return;
    var a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    var c = piles(S.rows).deck[0]; if (!c || S.sheet || (document.querySelector(".sheet.open") && !S.el.closest(".sheet"))) return;
    if (e.key === "ArrowRight" && ((c.overlap && c.overlap.clientFlag === "maybe") || (!c.msgDraft && !S.msg))) return;
    e.preventDefault(); leave(c.id, e.key === "ArrowRight" ? "yes" : "skip");
  });
  /** Keep whatever she is typing when something else on the page changes. */
  function redraw() {
    var keep = {}, on = document.activeElement && document.activeElement.id, b = document.getElementById("rv-body"), y = b && b.scrollTop;
    if (S.el) S.el.querySelectorAll("textarea,input").forEach(function (e) { if (e.id && e.value !== e.defaultValue) keep[e.id] = e.value; });
    draw();
    Object.keys(keep).forEach(function (id) { var e = document.getElementById(id); if (e) e.value = keep[id]; });
    if (y) { b = document.getElementById("rv-body"); if (b) b.scrollTop = y; }
    var f = on && document.getElementById(on); if (f) f.focus();
  }
  function loadMsg() {
    var job = S.jobId;
    return apiFetch("job-message/" + job).then(function (m) { if (S.jobId === job) { S.msg = m; if (CACHE[job]) CACHE[job].msg = m; redraw(); } })
      .catch(function (e) { if (typeof showToast === "function") showToast("Couldn't load the message: " + e.message, "error"); });
  }
  function reset(el, jobId) {
    if (S.jobId !== jobId) { S.last = null; S.open = {}; S.msgOpen = false; S.msg = null; S.req = null; S.read = null; S.step = ""; S.next = null; S.telling = false; S.sheet = null; S.waiting = null; S.sendTap = false; clearTimeout(S.timer); clearTimeout(S.sendTimer); }
    S.el = el; S.jobId = jobId;
  }
  /** Save a decision. The screen moves on right away and comes back if the save fails. */
  function decide(c, change, text) {
    var prev = { reviewStatus: c.reviewStatus, msgStatus: c.msgStatus, msgDraft: c.msgDraft }, last = S.last;
    Object.assign(c, change); S.last = text ? { id: c.id, text: text, skipped: change.reviewStatus === "skipped" } : null;
    draw(); if (S.onChange) S.onChange();
    return apiFetch("sourcing/" + c.id, { method: "PUT", body: Object.assign({}, change) }).catch(function (e) {
      Object.assign(c, prev); S.last = last; draw(); if (S.onChange) S.onChange();
      if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error");
    });
  }
  function byId(id) { return S.rows.find(function (x) { return x.id === id; }); }

  // ── Find people: Rachel requests a search; Claude's scheduled run picks it up ──
  function reqLine(r) {
    if (!r) return "";
    var when = function (v) { if (!v) return ""; var d = new Date(v); return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
    if (r.status === "queued") return "Search requested " + when(r.createdAt) + ". Bella picks it up on her next run during work hours.";
    if (r.status === "running") return "Bella is searching now (started " + when(r.startedAt) + ").";
    if (r.status === "done") return "Last search finished " + when(r.finishedAt) + (r.added != null ? ": " + r.added + " people added for review." : ".");
    if (r.status === "failed") return "Last search hit a problem" + (r.note ? ": " + r.note : "") + ". Tap Find people to try again.";
    return "";
  }
  function findHtml(jobId, r) {
    var open = r && (r.status === "queued" || r.status === "running");
    var x = '<div class="rv-find" id="rv-find-' + jobId + '">';
    x += '<div class="rv-find-row"><button class="rv-btn go" ' + (open ? "disabled" : "") + ' onclick="RV.findOpen(' + jobId + ')">' + (open ? (r.status === "running" ? "Searching…" : "Search requested") : "Find people") + "</button>";
    x += '<span class="rv-find-st">' + h(reqLine(r)) + "</span></div>";
    x += '<div class="rv-find-form" id="rv-find-form-' + jobId + '" style="display:none"><label class="rv-lbl">Must-haves (optional)</label>' +
      '<textarea class="rv-ta" id="rv-find-mh-' + jobId + '" rows="3" placeholder="e.g. current HB cert, 3+ yrs build, one go-live, W-2 preferred"></textarea>' +
      '<div class="rv-act"><button class="rv-btn go" onclick="RV.findGo(' + jobId + ')">Start search</button><button class="rv-btn ghost" onclick="RV.findCancel(' + jobId + ')">Cancel</button></div></div>';
    x += "</div>";
    return x;
  }

  var RV = {
    jd: function (open) { S.jdOpen = open; },
    sheet: function (k) { S.sheet = k; S.jdOpen = k === "job"; draw(); var b = document.querySelector(".rv-sheet .rv-btn.small"); if (k === "tell") { var t = document.getElementById("rv-tell"); if (t) t.focus(); } else if (b) b.focus(); },
    send: function () {
      var ready = piles(S.rows).ready, job = S.jobId; if (!ready.length || S.sendTap) return;
      // What's on the screen is what goes out, edits included.
      var fixes = ready.map(function (c) { var t = document.getElementById("rv-out-" + c.id); return { c: c, text: t ? t.value.trim() : null }; });
      if (fixes.some(function (f) { return f.text === null; })) { RV.sheet("send"); return; }
      if (fixes.some(function (f) { return !f.text; })) { if (typeof showToast === "function") showToast("One message is empty", "error"); return; }
      var b = document.querySelector(".rv-sendnow"); if (b) { b.disabled = true; b.textContent = "Starting…"; }
      S.sendTap = true;
      Promise.all(fixes.map(function (f) {
        if (f.text === String(f.c.msgDraft || "").trim()) return null;
        return apiFetch("sourcing/" + f.c.id, { method: "PUT", body: { msgDraft: f.text, msgStatus: "approved" } }).then(function () { f.c.msgDraft = f.text; });
      })).then(function () { return apiFetch("sourcing/" + job + "/send", { method: "POST", body: { ids: ready.map(function (c) { return c.id; }) } }); }).then(function (r) {
        if (S.jobId !== job) return;
        S.sendTap = false; S.last = null; S.sheet = null;
        if (r.queued) ready.forEach(function (c) { c.msgStatus = "queued"; });
        redraw(); watchSend(); if (S.onChange) S.onChange();
      }).catch(function (e) { S.sendTap = false; redraw(); if (typeof showToast === "function") showToast(e.message.replace(/^API \d+: /, ""), "error"); });
    },
    stop: function () {
      apiFetch("sourcing/" + S.jobId + "/send/stop", { method: "POST", body: {} }).then(function () { S.rows.forEach(function (c) { if (c.msgStatus === "queued") c.msgStatus = "approved"; }); redraw(); if (typeof showToast === "function") showToast("Stopped. The rest are waiting for you."); })
        .catch(function (e) { if (typeof showToast === "function") showToast("Didn't stop: " + e.message, "error"); });
    },
    plain: plain, jobDescription: jobDescription, pile: pile, card: card, canEmail: canEmail, list: list, facts: facts, factLine: factLine, about: about, actions: actions, outbox: outbox, sendBar: sendBar,
    load: function (el, jobId) {
      reset(el, jobId); S.onChange = null;
      // Seen this list before? Show it straight away and freshen it behind.
      var had = CACHE[jobId];
      if (had) { S.rows = had.rows; S.job = had.job; S.msg = had.msg; draw(); }
      else el.innerHTML = '<div class="rv"><div class="rv-skel"></div><div class="rv-skel big"></div></div>';
      return apiFetch("sourcing/" + jobId).then(function (r) {
        if (S.jobId !== jobId || S.el !== el) return;
        S.rows = r.data || []; S.job = r.job || null; CACHE[jobId] = { rows: S.rows, job: S.job, msg: S.msg }; if (RV.openSend) { RV.openSend = false; S.sheet = "send"; } redraw(); follow(); watchSend(); return loadMsg();
      }).catch(function (e) {
        el.innerHTML = '<div class="rv-empty">Couldn\'t load this list. ' + h(e.message) + "</div>";
      });
    },
    // Draw from rows the host already fetched (desktop Sourcing Board).
    show: function (el, jobId, rows, job, onChange) {
      reset(el, jobId); S.rows = rows || []; S.job = job || null; S.onChange = onChange || null; draw();
      if (!S.msg) loadMsg();
      if (!S.req) follow();
    },
    yes: function (id) { leave(id, "yes"); },
    skip: function (id) { leave(id, "skip"); },
    why: function (id, i) {
      var c = byId(id); if (!c || !S.last || S.last.id !== id) return;
      c.reviewNote = WHY[i]; S.last.why = WHY[i]; redraw();
      apiFetch("sourcing/" + id, { method: "PUT", body: { reviewNote: WHY[i] } }).then(function () { if (i === 0) { if (typeof showToast === "function") showToast((c.company || "Their employer") + " is off limits for every job now"); refresh(); } }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    tell: function () {
      var t = document.getElementById("rv-tell"), text = t ? t.value.trim() : "", job = S.jobId;
      if (!text) { if (t) t.focus(); return; }
      if (S.telling) return;
      S.telling = true; redraw();
      apiFetch("sourcing/" + job + "/feedback", { method: "POST", body: { text: text } }).then(function (r) {
        if (S.jobId !== job) return;
        S.telling = false; S.last = null; S.sheet = null; var e = document.getElementById("rv-tell"); if (e) e.value = "";
        var gone = {}; (r.removed || []).forEach(function (id) { gone[id] = 1; });
        S.rows.forEach(function (c) { if (gone[c.id]) c.reviewStatus = "skipped"; });
        redraw(); if (S.onChange) S.onChange();
        if (typeof showToast === "function") showToast((r.removed && r.removed.length ? "Took " + r.removed.length + " off this list. " : "No one on the list goes against that. ") + "Searching again with your note.");
        return follow();
      }).catch(function (e) { S.telling = false; redraw(); if (typeof showToast === "function") showToast("Didn't go through: " + e.message, "error"); });
    },
    more25: function () {
      apiFetch("sourcing/" + S.jobId + "/find", { method: "POST", body: {} }).then(function () { if (typeof showToast === "function") showToast("Bella's looking"); S.sheet = null; redraw(); return follow(); })
        .catch(function (e) { if (typeof showToast === "function") showToast("Didn't start: " + e.message, "error"); });
    },
    forget: function (id) {
      apiFetch("sourcing-notes/" + id, { method: "DELETE" }).then(function () { var q = (S.req || []).find(function (x) { return x.id === id; }); if (q) q.mustHaves = ""; redraw(); })
        .catch(function (e) { if (typeof showToast === "function") showToast("Didn't remove: " + e.message, "error"); });
    },
    // Undo: back to needing a decision. A message she typed for them stays.
    emailInstead: function (id, btn) {
      var c = byId(id); if (!c) return;
      btn.disabled = true; btn.textContent = "Writing…";
      apiFetch("sourcing/" + S.jobId + "/email-instead", { method: "POST", body: { id: id } }).then(function (r) {
        c.msgNote = "Email to " + r.to + " is waiting for your OK on Today."; redraw();
        if (typeof showToast === "function") showToast("Email written. Read and approve it on Today");
      }).catch(function (e) { btn.disabled = false; btn.textContent = "Email instead"; if (typeof showToast === "function") showToast(e.message, "error"); });
    },
    back: function (id) {
      var c = byId(id); if (!c || c.msgStatus === "sent") return;
      decide(c, { reviewStatus: "pending", reviewNote: "", msgStatus: c.msgDraft ? "drafted" : "none" }, "");
    },
    saveJobMsg: function () {
      var body = {}; ["subject", "fresh", "known"].forEach(function (k) { var e = document.getElementById("rv-jm-" + k); if (e) body[k] = e.value; });
      apiFetch("job-message/" + S.jobId, { method: "PUT", body: body }).then(function (m) {
        S.msg = m; S.sheet = null; draw();
        if (typeof showToast === "function") showToast(m.updated ? "Saved. " + m.updated + " waiting messages updated too." : "Saved");
      }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    clientOk: function (id) {
      var c = byId(id); if (!c) return;
      apiFetch("sourcing/" + id, { method: "PUT", body: { clientOk: true } }).then(function () {
        c.clientOk = true;
        if (c.overlap) {
          c.overlap.clientFlag = null;
          c.overlap.reasons = (c.overlap.reasons || []).map(function (r) { return /confirm before approving/.test(r) ? r.replace(/\. Could be part of current client (.*); confirm before approving\./, "; you confirmed this is not client $1.") : r; });
        }
        redraw(); if (S.onChange) S.onChange();
      }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    // Renders the Find people control into el for a job, with the latest request's status.
    find: function (el, jobId) {
      if (!el) return;
      el.innerHTML = findHtml(jobId, null);
      apiFetch("sourcing-requests", { jobId: jobId }).then(function (r) {
        el.innerHTML = findHtml(jobId, (r.data || [])[0] || null);
      }).catch(function () {});
    },
    findOpen: function (jobId) { if (document.querySelector(".rv")) { RV.sheet("tell"); return; } var f = document.getElementById("rv-find-form-" + jobId); if (f) f.style.display = "block"; },
    findCancel: function (jobId) { var f = document.getElementById("rv-find-form-" + jobId); if (f) f.style.display = "none"; },
    findGo: function (jobId) {
      var mh = (document.getElementById("rv-find-mh-" + jobId) || {}).value || "";
      apiFetch("sourcing/" + jobId + "/find", { method: "POST", body: { mustHaves: mh } }).then(function (r) {
        var box = document.getElementById("rv-find-" + jobId);
        if (box) box.outerHTML = findHtml(jobId, r.request);
        if (typeof showToast === "function") showToast(r.existing ? "Already requested for this job" : "Search requested. You'll see people here when it's done.");
      }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    // Small list of jobs waiting on review, for home screens.
    summary: function () { return apiFetch("sourcing-review").then(function (r) { return r.data || []; }); },
  };
  RV.bellaRead = function (r, stale) { var was = S.read, ws = S.readStale; S.read = r; S.readStale = !!stale; try { return bellaRead(); } finally { S.read = was; S.readStale = ws; } };
  window.RV = RV;

  var css = ".rv{max-width:760px;margin:0 auto;padding:12px 0 24px;font-size:15px;color:#0f172a}" +
    ".rv-jd{margin:0 12px 12px;background:#fff;border:1px solid #e3e8ef;border-radius:12px}.rv-jd summary{padding:13px 14px;min-height:20px;font-weight:600;cursor:pointer;color:#176087}" +
    ".rv-jd>div{padding:0 14px 14px;white-space:pre-line;font-size:15px;line-height:1.5;max-height:50vh;overflow:auto}.rv-jdalt{margin-top:14px;padding:10px 12px;background:#fff4dc;border-radius:8px;white-space:pre-line}" +
    ".rv-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:4px 16px 14px}" +
    ".rv-job{font-size:19px;font-weight:700;line-height:1.25}.rv-jobsub{color:#64748b;font-size:13px;margin-top:3px}" +
    ".rv-count{text-align:right;font-size:12px;color:#64748b;line-height:1.5;flex-shrink:0}.rv-count b{color:#0f172a;font-size:15px}" +
    ".rv-card{background:#fff;border:1px solid #e5e9ef;border-radius:14px;padding:16px;margin:0 12px 12px;box-shadow:0 1px 2px rgba(15,23,42,.04)}" +
    ".rv-card.rv-approved{border-color:#86efac}.rv-card.rv-skipped{opacity:.7}" +
    ".rv-head{display:flex;justify-content:space-between;align-items:center;gap:8px}" +
    ".rv-name{font-size:17px;font-weight:700}.rv-name a{color:#0E2E47;text-decoration:none}.rv-name a:hover{text-decoration:underline}" +
    ".rv-sub{color:#475569;font-size:14px;margin-top:2px}" +
    ".rv-pill{font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px;flex-shrink:0}" +
    ".rv-pill.ok{background:#dcfce7;color:#166534}.rv-pill.warn{background:#fef3c7;color:#92400e}.rv-pill.bad{background:#fee2e2;color:#991b1b}.rv-pill.grey{background:#eef2f6;color:#475569}" +
    ".rv-facts{display:flex;flex-wrap:wrap;gap:6px 18px;margin:12px 0;font-size:14px}.rv-facts i{display:block;font-style:normal;font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em}" +
    ".rv-ov{border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.45}.rv-ov b{font-size:13px}.rv-ov ul{margin:4px 0 0;padding-left:18px}" +
    ".rv-ov.ok{background:#f0fdf4;color:#166534}.rv-ov.warn{background:#fffbeb;color:#92400e}.rv-ov.bad{background:#fef2f2;color:#991b1b}.rv-ov.grey{background:#f1f5f9;color:#475569}" +
    ".rv-emp{margin-top:8px;font-size:14px;color:#0f172a}.rv-empd{color:#64748b}.rv-tag{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;margin-right:4px;vertical-align:1px}.rv-tag.comp{background:#ede9fe;color:#5b21b6}.rv-tag.cons{background:#dcfce7;color:#166534}.rv-tag.fte{background:#dbeafe;color:#1e40af}.rv-tag.grey{background:#eef2f6;color:#475569}.rv-tag.warn{background:#fef3c7;color:#92400e}.rv-links{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:14px;font-size:14px;font-weight:600}.rv-links a{color:#176087;text-decoration:none;padding:6px 0}.rv-links a:hover{text-decoration:underline}.rv-retry{margin-top:6px;font-weight:600;color:#166534}.rv-steps{display:flex;gap:8px;margin:0 12px 14px}.rv-step{flex:1;min-height:44px;border:1.5px solid #cbd5e1;background:#fff;border-radius:10px;font-family:inherit;font-weight:600;font-size:15px;color:#475569;cursor:pointer}.rv-step b{display:inline-block;width:22px;height:22px;line-height:22px;border-radius:50%;background:#e2e8f0;color:#334155;margin-right:6px;font-size:12px}.rv-step.on{border-color:#176087;color:#0E2E47;background:#f0f7fb}.rv-step.on b{background:#176087;color:#fff}.rv-step:disabled{opacity:.5;cursor:not-allowed}.rv-badge{background:#dc2626;color:#fff;border-radius:999px;font-size:11px;padding:1px 7px;margin-left:4px}.rv-next{background:#f0f7fb;border:1px solid #cfe3ee;border-radius:12px;margin:0 12px 12px;padding:14px 16px;line-height:1.5}.rv-next .rv-btn{margin-left:6px}.rv-bulk{margin:0 12px 8px;text-align:right}.rv-lbl{display:block;font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 4px}.rv-in,.rv-ta{width:100%;box-sizing:border-box;border:1.5px solid #cbd5e1;border-radius:10px;padding:10px 12px;font:15px/1.5 inherit;font-family:inherit;color:#0f172a;background:#fff}.rv-ta{resize:vertical;min-height:150px}.rv-in:disabled,.rv-ta:disabled{background:#f8fafc;color:#475569}.rv-find{background:#fff;border:1px solid #e5e9ef;border-radius:12px;padding:12px 14px}.rv-find-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.rv-find-st{color:#475569;font-size:14px;flex:1;min-width:200px}.rv-stale{font-style:normal;font-size:12px;color:#b45309;font-weight:600}.rv-when{font-size:11px;opacity:.75;margin-top:4px}" +
    ".rv-sum{margin:12px 0 4px;line-height:1.5}" +
    ".rv-b{font-size:14px;margin-top:8px}.rv-b b{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.04em}.rv-b ul{margin:2px 0 0;padding-left:18px;line-height:1.5}" +
    ".rv-act{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:14px}" +
    ".rv-btn{min-height:44px;padding:0 18px;border-radius:10px;border:1.5px solid #cbd5e1;background:#fff;font-family:inherit;font-weight:600;font-size:15px;color:#334155;cursor:pointer}" +
    ".rv-btn.go{background:#15803d;border-color:#15803d;color:#fff;flex:1;max-width:220px}.rv-btn.go:disabled{background:#cbd5e1;border-color:#cbd5e1;cursor:not-allowed}" +
    ".rv-btn.ghost{border-color:transparent;color:#176087}.rv-btn:active{transform:scale(.98)}" +
    ".rv-done{font-weight:600;color:#64748b}.rv-done.ok{color:#15803d}" +
    ".rv-sec{display:block;width:calc(100% - 24px);margin:18px 12px 8px;padding:0;border:0;background:none;text-align:left;font-family:inherit;font-weight:600;font-size:13px;color:#64748b}" +
    ".rv-toggle{cursor:pointer;min-height:44px}" +
    ".rv-chips{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.rv-chips span{background:#eef2f6;color:#334155;border-radius:999px;padding:5px 12px;font-size:14px}" +
    ".rv-more{margin-top:10px}.rv-more summary{min-height:44px;display:flex;align-items:center;color:#176087;font-weight:600;cursor:pointer}.rv-more .rv-facts{flex-direction:column;gap:10px;margin:4px 0 12px}" +
    ".rv-act.rv-big .rv-btn{flex:1;min-height:54px;font-size:17px}.rv-act.rv-big .rv-btn.go{flex:2;max-width:none}" +
    ".rv-last{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 12px 10px;padding:4px 4px 4px 14px;background:#eef2f6;border-radius:12px;font-size:15px}" +
    ".rv-jd .rv-plain{white-space:normal;max-height:none}.rv-plain p{margin:0;color:#475569}" +
    ".rv-list{margin:0 12px 12px;background:#fff;border:1px solid #e3e8ef;border-radius:12px}.rv-list summary{padding:13px 14px;font-weight:600;cursor:pointer}.rv-list summary b{color:#64748b;margin-left:4px}" +
    ".rv-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid #eef1f5}.rv-rn{font-weight:600}.rv-rn a{color:#0E2E47;text-decoration:none}" +
    ".rv-card{transition:transform .17s ease-out,opacity .17s}.rv-card[data-go=yes]{border-color:#15803d;box-shadow:0 0 0 3px #bbf7d0}.rv-card[data-go=skip]{border-color:#94a3b8;box-shadow:0 0 0 3px #e2e8f0}.rv{overflow-x:clip}" +
    "@media(max-width:700px){.rv-act.rv-big{position:sticky;bottom:calc(var(--tab,0px) + env(safe-area-inset-bottom));background:#fff;margin:14px -16px -16px;padding:10px 16px 14px;border-radius:0 0 14px 14px}}" +
    ".rv-why{display:flex;gap:8px;align-items:center;margin:0 0 12px;padding:0 12px;overflow-x:auto;scrollbar-width:none}.rv-why::-webkit-scrollbar{display:none}.rv-why span{font-size:14px;font-weight:600;color:#475569;flex-shrink:0}.rv-why button{flex-shrink:0;min-height:40px;padding:0 14px;border-radius:999px;border:1.5px solid #cbd5e1;background:#fff;font-family:inherit;font-weight:600;font-size:14px;color:#334155;cursor:pointer}.rv-why button.on{background:#176087;border-color:#176087;color:#fff}" +
    ".rv-tell{margin:0 12px 12px;background:#fff;border:1px solid #e3e8ef;border-radius:14px;padding:16px}.rv-tl{display:block;font-weight:700;font-size:16px;margin-bottom:8px}.rv-tell .rv-ta{min-height:84px}.rv-tell .rv-find-st{margin:12px 0 0}.rv-notes{margin-top:10px}.rv-notes summary{min-height:44px;display:flex;align-items:center;gap:6px;font-weight:600;color:#176087;cursor:pointer}.rv-notes .rv-row{padding:10px 0}" +
    ".rv{max-width:640px}.rv-top{display:block;padding:6px 16px 12px}.rv-job{font-size:20px}.rv-jobsub{font-size:15px}.rv-jobsub b{color:#0f172a}.rv-prog{height:6px;border-radius:3px;background:#dde5ec;margin-top:10px;overflow:hidden}.rv-prog i{display:block;height:100%;background:#15803d;border-radius:3px;transition:width .25s}" +
    ".rv h2.rv-name{margin:0;font-size:24px;line-height:1.2;letter-spacing:-.01em}.rv-li{flex-shrink:0;display:flex;align-items:center;min-height:44px;padding:0 4px;color:#176087;font-weight:600;font-size:15px;text-decoration:none}.rv-card{padding:14px 18px 18px;border-radius:18px}.rv-card .rv-head{align-items:flex-start}.rv-card .rv-name{padding-top:8px}.rv-card .rv-sub{font-size:16px;color:#334155}.rv-line{font-size:14px;color:#64748b;margin-top:6px}.rv-line.known{color:#15803d;font-weight:600}.rv-card .rv-ov{margin-top:12px;font-size:14px}.rv-sum{font-size:17px;line-height:1.45;margin:14px 0 4px}" +
    ".rv-jobs{list-style:none;margin:14px 0 0;padding:12px 0 0;border-top:1px solid #eef1f5}.rv-jobs li{display:flex;gap:12px;padding:5px 0;font-size:15px;line-height:1.35}.rv-jobs span{flex:0 0 88px;white-space:nowrap;color:#64748b;font-variant-numeric:tabular-nums}.rv-jobs i{display:block;font-style:normal;color:#64748b;font-size:14px}.rv-cert{margin-top:12px;font-size:15px}.rv-pts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:4px 20px;margin-top:8px}" +
    ".rv-bar{display:flex;gap:10px;margin:0 12px 12px}.rv-bar .rv-btn{flex:1;min-height:56px;font-size:18px;border-radius:14px}.rv-bar .rv-btn.go{flex:2;max-width:none}.rv-page .rv-bar{position:fixed;z-index:15;left:0;right:0;bottom:calc(var(--tab,0px) + env(safe-area-inset-bottom));max-width:640px;margin:0 auto;padding:10px 12px;background:#f6f8fa;border-top:1px solid #e3e8ef}.rv-page{padding-bottom:96px}" +
    ".rv-btn.small{min-height:44px;padding:0 14px;font-size:15px;flex-shrink:0}.rv-btn.wide{display:block;width:100%;max-width:none;min-height:52px;margin-top:10px;font-size:16px}.rv-btn:disabled{opacity:.6}" +
    ".rv-send{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 12px 12px;padding:12px 12px 12px 16px;border-radius:14px;background:#dcfce7;color:#14532d}.rv-send.on{background:#e0eff7;color:#0E2E47}.rv-send b{display:block;font-size:16px}.rv-send span{font-size:14px}.rv-send .rv-btn.go{flex:0 0 auto;max-width:none}.rv-fail{display:block;width:calc(100% - 24px);margin:0 12px 12px;min-height:44px;border:0;border-radius:12px;background:#fee2e2;color:#991b1b;font-family:inherit;font-weight:600;font-size:15px;cursor:pointer}" +
    ".rv-nav{display:flex;gap:6px;margin:0 12px 12px}.rv-nav button{flex:1 1 auto;min-height:44px;padding:0 8px;white-space:nowrap;border:0;border-radius:12px;background:#e8eef3;color:#334155;font-family:inherit;font-weight:600;font-size:14px;cursor:pointer}" +
    ".rv-done2{margin:0 12px 12px;background:#fff;border:1px solid #e5e9ef;border-radius:18px;padding:32px 20px 20px;text-align:center}.rv-done2>b{font-size:20px}.rv-tick{width:52px;height:52px;line-height:52px;margin:0 auto 12px;border-radius:50%;background:#dcfce7;color:#15803d;font-size:26px;font-weight:700}.rv-done2 .rv-btn:first-of-type{margin-top:18px}" +
    ".rv-shade{position:fixed;inset:0;z-index:35;background:rgba(15,23,42,.45);display:flex;align-items:flex-end;justify-content:center}.rv-sheet{display:flex;flex-direction:column;width:100%;max-width:640px;max-height:88vh;background:#fff;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}.rv-sheet header{position:static;background:none;color:#0f172a;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px 8px}.rv-sheet h2{margin:0;font-size:20px}.rv-body{overflow:auto;padding:4px 18px 22px;-webkit-overflow-scrolling:touch}@media(min-width:700px){.rv-shade{align-items:center}.rv-sheet{border-radius:20px}}" +
    ".rv-out{padding:14px 0;border-top:1px solid #eef1f5}.rv-out:first-child{border-top:0;padding-top:4px}.rv-how{margin:10px 0 6px;font-size:13px;font-weight:600;color:#475569}.rv-out .rv-btn.small{margin-top:8px}.rv-sendnow{position:sticky;bottom:8px;margin-top:12px}" +
    ".rv-about{margin:10px 0;padding:10px 12px;border-radius:10px;background:#f1f5f9;font-size:14px;line-height:1.45;color:#334155}.rv-about>b{color:#0f172a;font-size:15px}.rv-about p{margin:8px 0}.rv-about .rv-jobs{margin:8px 0 0}" +
    ".rv-f3{display:flex;flex-direction:column;gap:1px;margin-top:4px;font-size:12px;line-height:1.4;color:#64748b}.rv-f3 .known{color:#166534;font-weight:600}.rv-f3 .warn{color:#92400e;font-weight:600}" +
    ".rv-hint{font-size:14px;color:#64748b;line-height:1.45;margin:8px 0}.rv-lh{font-size:15px;margin:20px 0 4px}.rv-read{margin:4px 0 8px;padding-left:20px;font-size:15px;line-height:1.5;color:#0f172a}.rv-read li{margin:3px 0}.rv-lh:first-child{margin-top:0}.rv-lh span{color:#64748b}.rv-body .rv-row{padding:10px 0}.rv-jdtext .rv-jd{margin:0;border:0}.rv-jdtext .rv-jd summary{display:none}.rv-jdtext .rv-jd>div{max-height:none;padding:0;font-size:16px}" +
    ".rv-skel{height:64px;margin:12px;border-radius:14px;background:#e8eef3;animation:rvsk 1.1s ease-in-out infinite alternate}.rv-skel.big{height:380px}@keyframes rvsk{to{opacity:.5}}@media(prefers-reduced-motion:reduce){.rv-skel{animation:none}}" +
    ".rv-bh{margin-top:8px;font-size:15px;color:#475569}.rv-bh.in{color:#15803d}.rv-bh a{color:#176087;font-weight:600;margin-left:8px;display:inline-block;padding:6px 0}" +
    ".rv-empty{padding:28px 16px;text-align:center;color:#64748b}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();
