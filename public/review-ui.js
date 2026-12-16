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
  function knowsUs(c) { return !!c.candidateId || c.liDegree === 1; }
  /** Everyone falls in exactly one pile. "deck" is what still needs Rachel. */
  function pile(c) {
    if (c.msgStatus === "sent") return "sent";
    if (c.reviewStatus === "skipped" || blockedRow(c)) return "skipped";
    if (queued(c)) return "ready";
    return unchecked(c) ? "checking" : "deck";
  }
  function piles(rows) {
    var p = { deck: [], ready: [], sent: [], checking: [], skipped: [] };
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

  /** One person. Who they are, why they fit, anything to know first. The rest is under "More". */
  function card(c) {
    var r = c.aiRead || {}, v = VERDICT[r.verdict], ov = c.overlap || {};
    var maybeClient = ov.clientFlag === "maybe";
    var x = '<article class="rv-card" id="rv-' + c.id + '"><div class="rv-head"><div class="rv-name">' + nameLink(c) + "</div>" + (v ? '<span class="rv-pill ' + v[0] + '">' + v[1] + "</span>" : "") + "</div>";
    var sub = [c.title, c.company].filter(Boolean).join(" · ");
    if (sub) x += '<div class="rv-sub">' + h(sub) + "</div>";
    if (r.summary || r.why) x += '<p class="rv-sum">' + h(r.summary || r.why) + "</p>";

    var chips = [];
    chips.push(c.candidateId ? "Knows us: in Bullhorn" : c.liDegree === 1 ? "Knows you: 1st connection" : "New to us");
    if (c.availableMs && c.availableMs > Date.now() - 90 * 86400000) chips.push(c.availableMs <= Date.now() ? "Available now" : "Available " + day(c.availableMs));
    if (c.location) chips.push(c.location);
    x += '<div class="rv-chips">' + chips.map(function (t) { return "<span>" + h(t) + "</span>"; }).join("") + "</div>";

    var first = (ov.reasons || []).slice(0, 3);
    if (maybeClient || ov.status === "team_touched" || c.msgNote) {
      x += '<div class="rv-ov warn"><b>' + (maybeClient ? "Could be a current client" : ov.status === "team_touched" ? "The team has been in touch" : "Before sending") + "</b><ul>" + [c.msgNote].concat(first).filter(Boolean).map(function (t) { return "<li>" + h(t) + "</li>"; }).join("") + "</ul></div>";
    }

    // Someone whose message was written just for them: show it, since it isn't the job's message.
    if (c.msgDraft) x += '<label class="rv-lbl" for="rv-msg-' + c.id + '">Their message</label><textarea class="rv-ta" id="rv-msg-' + c.id + '" rows="' + Math.max(7, Math.ceil(c.msgDraft.length / 40) + (c.msgDraft.match(/\n/g) || []).length) + '">' + h(c.msgDraft) + "</textarea>";

    var em = c.employment, more = "";
    if (em) more += "<div><i>Works as</i>" + h([(EMP[em.type] || EMP.unknown)[1], where(em), em.detail].filter(Boolean).join(" · ")) + "</div>";
    if (c.certs) more += "<div><i>Certified in</i>" + h(c.certs) + "</div>";
    if (r.lastInApp) more += "<div><i>Last hands-on</i>" + h(r.lastInApp) + "</div>";
    if (r.why && r.summary) more += "<div><i>Why Bella picked them</i>" + h(r.why) + "</div>";
    if (!first.length) more += "<div><i>Team contact</i>None in Bullhorn or on the dashboard. Bella can't see the team's Recruiter messages.</div>";
    else if (ov.status === "clear") more += "<div><i>Team contact</i>" + h(first.join(" ")) + "</div>";
    more = '<div class="rv-facts">' + more + "</div>" + bullets("Strengths", r.strengths) + bullets("Watch", r.concerns) + bullets("Ask them", r.ask);
    if (c.recruiterUrl && c.publicLinkedinUrl) more += '<div class="rv-links"><a href="' + h(c.recruiterUrl) + '" target="_blank" rel="noopener">Open in Recruiter ↗</a></div>';
    if (c.candidateId && window.RV_OPEN_RECORD) more += '<div class="rv-links"><a href="#" onclick="RV_OPEN_RECORD(' + c.candidateId + ');return false">Open in Bullhorn</a></div>';
    x += '<details class="rv-more"' + (S.moreOpen ? " open" : "") + ' ontoggle="RV.more(this.open)"><summary>More about ' + h(c.firstName || c.name) + "</summary>" + more + "</details>";

    x += '<div class="rv-act rv-big"><button class="rv-btn" onclick="RV.skip(' + c.id + ')">Skip</button>';
    if (maybeClient) x += '<button class="rv-btn" onclick="RV.clientOk(' + c.id + ')">Not a client</button>';
    else x += '<button class="rv-btn go" onclick="RV.yes(' + c.id + ')"' + (c.msgDraft || S.msg ? "" : " disabled") + ">" + (c.msgDraft || S.msg ? "Yes, message them" : "Writing the message…") + "</button>";
    return x + "</div></article>";
  }

  /** Bullhorn stores HTML. Keep the line breaks and bullets, drop every tag; the caller escapes the result. */
  function plain(html) {
    return String(html || "").replace(/<\s*li[^>]*>/gi, "\n• ").replace(/<\s*(br|\/p|\/div|\/li|\/h\d|\/ul|\/ol)\s*\/?[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;|&rsquo;/gi, "'").replace(/&amp;/gi, "&")
      .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  /** The full job description, one tap away while reviewing. Says so when the public posting is different. */
  function jobDescription(j) {
    var inside = plain(j.description), pub = plain(j.publicDescription);
    if (!inside && !pub) return "";
    var body = h(inside || pub);
    if (inside && pub && inside !== pub) body += '<div class="rv-jdalt"><b>The public posting says something different:</b>\n' + h(pub) + "</div>";
    return '<details class="rv-jd"' + (S.jdOpen ? " open" : "") + ' ontoggle="RV.jd(this.open)"><summary>Job description</summary><div>' + body + "</div></details>";
  }

  /** The job's one message. Rachel reads it once; each person gets it with their own first name. */
  function jobMessage(p) {
    if (!S.msg) return "";
    var m = S.msg, mixed = p.deck.concat(p.ready), both = mixed.some(knowsUs) && mixed.some(function (c) { return !knowsUs(c); }), known = mixed.length > 0 && mixed.every(knowsUs);
    var box = function (k, label) { return '<label class="rv-lbl" for="rv-jm-' + k + '">' + label + '</label><textarea class="rv-ta" id="rv-jm-' + k + '" rows="11">' + h(m[k]) + "</textarea>"; };
    return '<details class="rv-jd"' + (S.msgOpen ? " open" : "") + ' ontoggle="RV.msgOpen(this.open)"><summary>The message they get</summary><div class="rv-plain">' +
      "<p>{firstName} becomes each person's first name.</p>" +
      '<label class="rv-lbl" for="rv-jm-subject">Subject</label><input class="rv-in" id="rv-jm-subject" value="' + h(m.subject) + '">' +
      (both || !known ? box("fresh", both ? "People who are new to us" : "Message") : "") + (both || known ? box("known", both ? "People who know us" : "Message") : "") +
      '<div class="rv-act"><button class="rv-btn go" onclick="RV.saveJobMsg()">Save</button></div></div></details>';
  }
  function list(key, title, rows, line, open) {
    if (!rows.length) return "";
    return '<details class="rv-list"' + (S.open[key] != null ? (S.open[key] ? " open" : "") : open ? " open" : "") + ' ontoggle="RV.listOpen(\'' + key + '\',this.open)"><summary>' + title + " <b>" + rows.length + "</b></summary>" +
      rows.map(function (c) { return '<div class="rv-row"><div><div class="rv-rn">' + nameLink(c) + '</div><div class="rv-sub">' + h(line(c)) + "</div></div>" + (key === "sent" || key === "checking" || blockedRow(c) ? "" : '<button class="rv-btn ghost" onclick="RV.back(' + c.id + ')">Undo</button>') + "</div>"; }).join("") + "</details>";
  }

  function draw() {
    if (!S.el) return;
    var p = piles(S.rows), j = S.job || {}, c = p.deck[0];
    var x = '<div class="rv"><div class="rv-top"><div><div class="rv-job">' + h(j.title || "Job " + S.jobId) + '</div><div class="rv-jobsub">' + h([j.client, j.startDate ? "starts " + day(j.startDate) : ""].filter(Boolean).join(" · ")) + "</div></div>" +
      (p.deck.length ? '<div class="rv-count"><b>' + p.deck.length + "</b> to go</div>" : "") + "</div>";
    if (S.last) x += '<div class="rv-last"><div>' + h(S.last.text) + '</div><button class="rv-btn ghost" onclick="RV.back(' + S.last.id + ')">Undo</button></div>';
    if (S.last && S.last.skipped) x += '<div class="rv-why"><span>Why?</span>' + WHY.map(function (w, i) { return '<button' + (S.last.why === w ? ' class="on"' : "") + ' onclick="RV.why(' + S.last.id + "," + i + ')">' + w + "</button>"; }).join("") + "</div>";
    if (c) x += card(c);
    else x += '<div class="rv-next">' + (S.rows.length ? "<b>You're done with this list.</b> " + (p.ready.length ? p.ready.length + (p.ready.length === 1 ? " person is" : " people are") + " ready to message." : "") : "No one here yet.") + (p.deck.length || !S.next ? "" : '<br><button class="rv-btn go" onclick="openReview(' + S.next.jobId + ')">Next: ' + h(S.next.title) + " (" + S.next.pending + ")</button>") + "</div>";
    x += tellBella();
    x += jobDescription(j) + jobMessage(p);
    x += list("ready", "Ready to send", p.ready, function (c) { return (c.liDegree === 1 ? "Goes from your personal LinkedIn" : "Goes from your Recruiter seat, up to 25 at a time"); }, true);
    x += list("sent", "Sent", p.sent, function (c) { return "Sent " + ago(c.msgSentAt); });
    x += list("checking", "Waiting on the team check", p.checking, function (c) { return [c.title, c.company].filter(Boolean).join(" · "); });
    x += list("skipped", "Skipped", p.skipped, function (c) { return blockedRow(c) ? OV[c.overlap.status].label : [c.title, c.reviewNote].filter(Boolean).join(" · "); });
    S.el.innerHTML = x + "</div>";
    if (!c && !S.next && S.next !== false) findNext();
    if (c) swipe(document.getElementById("rv-" + c.id), c);
  }

  var WHY = ["Not enough experience", "Wrong Epic area", "Wrong kind of role", "Too senior", "Already talking to them"];

  /** One box for "these aren't right" and "find more". Her notes for this job stay listed until she removes them. */
  function tellBella() {
    var r = S.req || [], now = r.find(function (q) { return q.status === "running"; }) || r.find(function (q) { return q.status === "queued"; }) || r[0];
    var line = !now ? "" : now.status === "running" ? (S.step || "Searching now") + "…" : now.status === "queued" ? "Search is next in line." : reqLine(now);
    var notes = r.filter(function (q) { return q.mustHaves; }).slice(0, 8);
    return '<section class="rv-tell" id="rv-find-host"><label class="rv-tl" for="rv-tell">List not right? Tell Bella what to change.</label>' +
      '<textarea class="rv-ta" id="rv-tell" rows="3" placeholder="e.g. These are too clinical. I need people who ran revenue cycle projects."></textarea>' +
      '<div class="rv-act"><button class="rv-btn go" id="rv-tell-go" onclick="RV.tell()"' + (S.telling ? " disabled" : "") + ">" + (S.telling ? "Updating the list…" : "Update the list") + '</button><button class="rv-btn ghost" onclick="RV.more25()"' + (now && /queued|running/.test(now.status) ? " disabled" : "") + ">Find more people</button></div>" +
      (line ? '<p class="rv-find-st">' + h(line) + "</p>" : "") +
      (notes.length ? '<details class="rv-notes"' + (S.notesOpen ? " open" : "") + ' ontoggle="RV.notesOpen(this.open)"><summary>What Bella knows about this job <b>' + notes.length + "</b></summary>" + notes.map(function (q) { return '<div class="rv-row"><div>' + h(q.mustHaves) + '</div><button class="rv-btn ghost" onclick="RV.forget(' + q.id + ')">Remove</button></div>'; }).join("") + "</details>" : "") + "</section>";
  }
  function working() { return (S.req || []).some(function (q) { return q.status === "queued" || q.status === "running"; }); }
  /** While Bella searches: show the step she's on, then bring new people in without a refresh. */
  function follow() {
    var job = S.jobId; clearTimeout(S.timer);
    return Promise.all([apiFetch("sourcing-requests", { jobId: job }), apiFetch("sourcing-engine/progress").catch(function () { return { jobs: [] }; })]).then(function (r) {
      if (S.jobId !== job) return;
      var was = working(), mine = (r[1].jobs || []).find(function (b) { return b.jobId === job && b.status === "running"; }), pr = mine && mine.progress;
      S.req = r[0].data || []; S.step = pr ? pr.step + (pr.total ? " · " + pr.done + " of " + pr.total : "") : "";
      if (working()) S.timer = setTimeout(function () { if (S.jobId === job && document.getElementById("rv-tell")) follow(); }, 8000);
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
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !S.el || !S.el.isConnected || !S.el.offsetParent) return;
    var a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    var c = piles(S.rows).deck[0]; if (!c || (document.querySelector(".sheet.open") && !S.el.closest(".sheet"))) return;
    if (e.key === "ArrowRight" && ((c.overlap && c.overlap.clientFlag === "maybe") || (!c.msgDraft && !S.msg))) return;
    e.preventDefault(); leave(c.id, e.key === "ArrowRight" ? "yes" : "skip");
  });
  /** Keep whatever she is typing when something else on the page changes. */
  function redraw() {
    var keep = {}; if (S.el) S.el.querySelectorAll("textarea,input").forEach(function (e) { if (e.id) keep[e.id] = e.value; });
    draw();
    Object.keys(keep).forEach(function (id) { var e = document.getElementById(id); if (e) e.value = keep[id]; });
  }
  function loadMsg() {
    var job = S.jobId; S.msg = null;
    return apiFetch("job-message/" + job).then(function (m) { if (S.jobId === job) { S.msg = m; redraw(); } })
      .catch(function (e) { if (typeof showToast === "function") showToast("Couldn't load the message: " + e.message, "error"); });
  }
  function reset(el, jobId) {
    if (S.jobId !== jobId) { S.last = null; S.open = {}; S.msgOpen = false; S.msg = null; S.req = null; S.step = ""; S.next = null; S.telling = false; clearTimeout(S.timer); }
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
    more: function (open) { S.moreOpen = open; },
    msgOpen: function (open) { S.msgOpen = open; },
    listOpen: function (k, open) { S.open[k] = open; },
    plain: plain, jobDescription: jobDescription, pile: pile, card: card,
    load: function (el, jobId) {
      reset(el, jobId); S.onChange = null;
      el.innerHTML = '<div class="rv-empty">Loading…</div>';
      return apiFetch("sourcing/" + jobId).then(function (r) {
        if (S.jobId !== jobId) return;
        S.rows = r.data || []; S.job = r.job || null; draw(); follow(); return loadMsg();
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
      apiFetch("sourcing/" + id, { method: "PUT", body: { reviewNote: WHY[i] } }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    notesOpen: function (open) { S.notesOpen = open; },
    tell: function () {
      var t = document.getElementById("rv-tell"), text = t ? t.value.trim() : "", job = S.jobId;
      if (!text) { if (t) t.focus(); return; }
      if (S.telling) return;
      S.telling = true; redraw();
      apiFetch("sourcing/" + job + "/feedback", { method: "POST", body: { text: text } }).then(function (r) {
        if (S.jobId !== job) return;
        S.telling = false; S.last = null; var e = document.getElementById("rv-tell"); if (e) e.value = "";
        var gone = {}; (r.removed || []).forEach(function (id) { gone[id] = 1; });
        S.rows.forEach(function (c) { if (gone[c.id]) c.reviewStatus = "skipped"; });
        redraw(); if (S.onChange) S.onChange();
        if (typeof showToast === "function") showToast((r.removed && r.removed.length ? "Took " + r.removed.length + " off this list. " : "No one on the list goes against that. ") + "Searching again with your note.");
        return follow();
      }).catch(function (e) { S.telling = false; redraw(); if (typeof showToast === "function") showToast("Didn't go through: " + e.message, "error"); });
    },
    more25: function () {
      apiFetch("sourcing/" + S.jobId + "/find", { method: "POST", body: {} }).then(function () { if (typeof showToast === "function") showToast("Bella's looking"); return follow(); })
        .catch(function (e) { if (typeof showToast === "function") showToast("Didn't start: " + e.message, "error"); });
    },
    forget: function (id) {
      apiFetch("sourcing-notes/" + id, { method: "DELETE" }).then(function () { var q = (S.req || []).find(function (x) { return x.id === id; }); if (q) q.mustHaves = ""; redraw(); })
        .catch(function (e) { if (typeof showToast === "function") showToast("Didn't remove: " + e.message, "error"); });
    },
    // Undo: back to needing a decision. A message she typed for them stays.
    back: function (id) {
      var c = byId(id); if (!c || c.msgStatus === "sent") return;
      decide(c, { reviewStatus: "pending", reviewNote: "", msgStatus: c.msgDraft ? "drafted" : "none" }, "");
    },
    saveJobMsg: function () {
      var body = {}; ["subject", "fresh", "known"].forEach(function (k) { var e = document.getElementById("rv-jm-" + k); if (e) body[k] = e.value; });
      apiFetch("job-message/" + S.jobId, { method: "PUT", body: body }).then(function (m) {
        S.msg = m; S.msgOpen = false; draw();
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
    findOpen: function (jobId) { var t = document.getElementById("rv-tell"); if (t) { t.focus(); return; } var f = document.getElementById("rv-find-form-" + jobId); if (f) f.style.display = "block"; },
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
    ".rv-emp{margin-top:8px;font-size:14px;color:#0f172a}.rv-empd{color:#64748b}.rv-tag{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;margin-right:4px;vertical-align:1px}.rv-tag.comp{background:#ede9fe;color:#5b21b6}.rv-tag.cons{background:#dcfce7;color:#166534}.rv-tag.fte{background:#dbeafe;color:#1e40af}.rv-tag.grey{background:#eef2f6;color:#475569}.rv-tag.warn{background:#fef3c7;color:#92400e}.rv-links{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:14px;font-size:14px;font-weight:600}.rv-links a{color:#176087;text-decoration:none;padding:6px 0}.rv-links a:hover{text-decoration:underline}.rv-retry{margin-top:6px;font-weight:600;color:#166534}.rv-steps{display:flex;gap:8px;margin:0 12px 14px}.rv-step{flex:1;min-height:44px;border:1.5px solid #cbd5e1;background:#fff;border-radius:10px;font:600 15px inherit;font-family:inherit;color:#475569;cursor:pointer}.rv-step b{display:inline-block;width:22px;height:22px;line-height:22px;border-radius:50%;background:#e2e8f0;color:#334155;margin-right:6px;font-size:12px}.rv-step.on{border-color:#176087;color:#0E2E47;background:#f0f7fb}.rv-step.on b{background:#176087;color:#fff}.rv-step:disabled{opacity:.5;cursor:not-allowed}.rv-badge{background:#dc2626;color:#fff;border-radius:999px;font-size:11px;padding:1px 7px;margin-left:4px}.rv-next{background:#f0f7fb;border:1px solid #cfe3ee;border-radius:12px;margin:0 12px 12px;padding:14px 16px;line-height:1.5}.rv-next .rv-btn{margin-left:6px}.rv-bulk{margin:0 12px 8px;text-align:right}.rv-lbl{display:block;font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 4px}.rv-in,.rv-ta{width:100%;box-sizing:border-box;border:1.5px solid #cbd5e1;border-radius:10px;padding:10px 12px;font:15px/1.5 inherit;font-family:inherit;color:#0f172a;background:#fff}.rv-ta{resize:vertical;min-height:150px}.rv-in:disabled,.rv-ta:disabled{background:#f8fafc;color:#475569}.rv-find{background:#fff;border:1px solid #e5e9ef;border-radius:12px;padding:12px 14px}.rv-find-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.rv-find-st{color:#475569;font-size:14px;flex:1;min-width:200px}.rv-stale{font-style:normal;font-size:12px;color:#b45309;font-weight:600}.rv-when{font-size:11px;opacity:.75;margin-top:4px}" +
    ".rv-sum{margin:12px 0 4px;line-height:1.5}" +
    ".rv-b{font-size:14px;margin-top:8px}.rv-b b{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.04em}.rv-b ul{margin:2px 0 0;padding-left:18px;line-height:1.5}" +
    ".rv-act{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:14px}" +
    ".rv-btn{min-height:44px;padding:0 18px;border-radius:10px;border:1.5px solid #cbd5e1;background:#fff;font:600 15px inherit;font-family:inherit;color:#334155;cursor:pointer}" +
    ".rv-btn.go{background:#15803d;border-color:#15803d;color:#fff;flex:1;max-width:220px}.rv-btn.go:disabled{background:#cbd5e1;border-color:#cbd5e1;cursor:not-allowed}" +
    ".rv-btn.ghost{border-color:transparent;color:#176087}.rv-btn:active{transform:scale(.98)}" +
    ".rv-done{font-weight:600;color:#64748b}.rv-done.ok{color:#15803d}" +
    ".rv-sec{display:block;width:calc(100% - 24px);margin:18px 12px 8px;padding:0;border:0;background:none;text-align:left;font:600 13px inherit;font-family:inherit;color:#64748b}" +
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
    ".rv-why{display:flex;gap:8px;align-items:center;margin:0 0 12px;padding:0 12px;overflow-x:auto;scrollbar-width:none}.rv-why::-webkit-scrollbar{display:none}.rv-why span{font-size:14px;font-weight:600;color:#475569;flex-shrink:0}.rv-why button{flex-shrink:0;min-height:40px;padding:0 14px;border-radius:999px;border:1.5px solid #cbd5e1;background:#fff;font:600 14px inherit;font-family:inherit;color:#334155;cursor:pointer}.rv-why button.on{background:#176087;border-color:#176087;color:#fff}" +
    ".rv-tell{margin:0 12px 12px;background:#fff;border:1px solid #e3e8ef;border-radius:14px;padding:16px}.rv-tl{display:block;font-weight:700;font-size:16px;margin-bottom:8px}.rv-tell .rv-ta{min-height:84px}.rv-tell .rv-find-st{margin:12px 0 0}.rv-notes{margin-top:10px}.rv-notes summary{min-height:44px;display:flex;align-items:center;gap:6px;font-weight:600;color:#176087;cursor:pointer}.rv-notes .rv-row{padding:10px 0}" +
    ".rv-empty{padding:28px 16px;text-align:center;color:#64748b}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();
