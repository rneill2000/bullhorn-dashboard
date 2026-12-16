/* Pipeline review — Rachel approves or skips each sourced person before any
   message is written. Shared by the desktop dashboard and the phone view (/m).
   Needs apiFetch() and showToast() from the host page. */
(function () {
  var S = { jobId: null, job: null, rows: [], el: null, showSkipped: false };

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
      return (va == null ? 2 : va) - (vb == null ? 2 : vb) || (a.name || "").localeCompare(b.name || "");
    });
  }

  function bullets(title, arr) {
    if (!arr || !arr.length) return "";
    return '<div class="rv-b"><b>' + title + "</b><ul>" + arr.map(function (x) { return "<li>" + h(x) + "</li>"; }).join("") + "</ul></div>";
  }

  function card(c) {
    var ov = (c.overlap && c.overlap.status) || "unchecked";
    var o = OV[ov] || OV.unchecked;
    if (c.overlap && c.overlap.clientFlag === "maybe" && ov !== "client" && ov !== "on_job") o = { cls: "warn", label: "Possible current client", note: "" };
    var reasons = (c.overlap && c.overlap.reasons) || [];
    var r = c.aiRead || null;
    var v = r && VERDICT[r.verdict];
    var status = c.reviewStatus || "pending";
    var x = '<article class="rv-card rv-' + status + '" id="rv-' + c.id + '">';

    x += '<div class="rv-head"><div class="rv-name">';
    var pub = c.publicLinkedinUrl || "";
    x += pub ? '<a href="' + h(pub) + '" target="_blank" rel="noopener">' + h(c.name) + "</a>" : h(c.name);
    x += "</div>";
    if (v) x += '<span class="rv-pill ' + v[0] + '">' + v[1] + "</span>";
    x += "</div>";
    var sub = [c.title, c.company].filter(Boolean).join(" · ");
    if (sub) x += '<div class="rv-sub">' + h(sub) + "</div>";
    var em = c.employment;
    if (em) {
      var ek = EMP[em.type] || EMP.unknown;
      x += '<div class="rv-emp"><span class="rv-tag ' + ek[0] + '">' + ek[1] + "</span> " + h(where(em)) + (em.detail ? '<span class="rv-empd"> · ' + h(em.detail) + "</span>" : "") + "</div>";
    }

    x += '<div class="rv-facts">';
    var stale = c.availableMs && c.availableMs < Date.now() - 90 * 86400000;
    x += "<span><i>Available</i>" + (c.availableMs ? h(day(c.availableMs)) + (stale ? ' <em class="rv-stale">old date, confirm</em>' : "") : "Ask") + "</span>";
    if (c.certs) x += "<span><i>Certs</i>" + h(c.certs) + "</span>";
    if (r && r.lastInApp) x += "<span><i>Last hands-on</i>" + h(r.lastInApp) + "</span>";
    if (c.liDegree) x += "<span><i>Your LinkedIn</i>" + (c.liDegree === 1 ? "1st connection" : c.liDegree === 2 ? "2nd" : "3rd+") + "</span>";
    if (c.location) x += "<span><i>Location</i>" + h(c.location) + "</span>";
    x += "<span><i>Bullhorn</i>" + (c.candidateId ? "In Bullhorn" + (c.bhStatus ? " · " + h(c.bhStatus) : "") : "Not in Bullhorn") + "</span>";
    x += "</div>";

    x += '<div class="rv-ov ' + o.cls + '"><b>' + o.label + "</b>";
    if (reasons.length) x += "<ul>" + reasons.map(function (t) { return "<li>" + h(t) + "</li>"; }).join("") + "</ul>";
    else if (o.note) x += "<div>" + o.note + "</div>";
    if (c.overlap && c.overlap.retouch) x += '<div class="rv-retry">No reply, so it\'s worth another try' + (c.overlap.retouch.channel === "personal" ? ", from your personal LinkedIn (1st connection)." : ".") + "</div>";
    if (c.overlap && c.overlap.checkedAt) x += '<div class="rv-when">Checked ' + ago(c.overlap.checkedAt) + "</div>";
    x += "</div>";

    if (r) {
      if (r.summary) x += '<p class="rv-sum">' + h(r.summary) + "</p>";
      x += bullets("Strengths", r.strengths) + bullets("Watch", r.concerns) + bullets("Ask them", r.ask);
    }

    var links = [];
    if (c.publicLinkedinUrl) links.push('<a href="' + h(c.publicLinkedinUrl) + '" target="_blank" rel="noopener">LinkedIn profile ↗</a>');
    if (c.recruiterUrl) links.push('<a href="' + h(c.recruiterUrl) + '" target="_blank" rel="noopener">Recruiter ↗</a>');
    if (!c.publicLinkedinUrl && !c.recruiterUrl && c.linkedinUrl) links.push('<a href="' + h(c.linkedinUrl) + '" target="_blank" rel="noopener">LinkedIn ↗</a>');
    if (c.candidateId && window.RV_OPEN_RECORD) links.push('<a href="#" onclick="RV_OPEN_RECORD(' + c.candidateId + ');return false">Bullhorn record</a>');
    if (links.length) x += '<div class="rv-links">' + links.join("") + "</div>";
    x += '<div class="rv-act">';
    var clientMaybe = c.overlap && c.overlap.clientFlag === "maybe";
    if (ov === "on_job" || ov === "client") {
      x += '<span class="rv-done">Skipped automatically</span>';
    } else if (clientMaybe && status === "pending") {
      x += '<button class="rv-btn go" disabled title="Confirm the client question first">Approve</button>';
      x += '<button class="rv-btn" onclick="RV.clientOk(' + c.id + ')">Not a client</button>';
      x += '<button class="rv-btn" onclick="RV.set(' + c.id + ',\'skipped\')">Skip</button>';
    } else if (status === "approved") {
      x += '<span class="rv-done ok">✓ Approved</span><button class="rv-btn ghost" onclick="RV.set(' + c.id + ',\'pending\')">Undo</button>';
    } else if (status === "skipped") {
      x += '<span class="rv-done">Skipped</span><button class="rv-btn ghost" onclick="RV.set(' + c.id + ',\'pending\')">Undo</button>';
    } else {
      var locked = ov === "unchecked";
      x += '<button class="rv-btn go"' + (locked ? ' disabled title="Overlap check hasn\'t run yet"' : "") + ' onclick="RV.set(' + c.id + ',\'approved\')">Approve</button>';
      x += '<button class="rv-btn" onclick="RV.set(' + c.id + ',\'skipped\')">Skip</button>';
    }
    x += "</div></article>";
    return x;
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

  function waiting(rows) { return rows.filter(function (c) { return c.reviewStatus === "approved" && !c.msgDraft && (c.msgStatus || "none") === "none" && !blockedRow(c); }); }
  /** Take in drafts that arrived since we loaded. Everything else on screen stays as Rachel left it. */
  function takeDrafts(rows, fresh) {
    var by = {}, n = 0; fresh.forEach(function (c) { by[c.id] = c; });
    waiting(rows).forEach(function (c) { var f = by[c.id]; if (f && f.msgDraft) { c.msgDraft = f.msgDraft; c.msgSubject = f.msgSubject; c.msgNote = f.msgNote; c.msgStatus = f.msgStatus; n++; } });
    return n;
  }
  /** While Bella is writing, check every 2 seconds and show each draft as it lands. Stops after 2 minutes. */
  function watchDrafts() {
    if (S.watch || !waiting(S.rows).length) return;
    var job = S.jobId, tries = 0;
    S.watch = setInterval(function () {
      if (S.jobId !== job || !document.querySelector(".rv") || !waiting(S.rows).length || ++tries > 60) { clearInterval(S.watch); S.watch = null; return; }
      apiFetch("sourcing/" + job).then(function (r) {
        if (S.jobId !== job || !takeDrafts(S.rows, r.data || [])) return;
        var keep = {}; S.el.querySelectorAll("textarea,input").forEach(function (e) { if (e.id) keep[e.id] = e.value; });
        var on = document.activeElement && document.activeElement.id, y = window.scrollY;
        draw();
        Object.keys(keep).forEach(function (id) { var e = document.getElementById(id); if (e) e.value = keep[id]; });
        var f = on && document.getElementById(on); if (f) f.focus();
        window.scrollTo(0, y);
      }).catch(function () {});
    }, 2000);
  }

  function draw() {
    if (!S.el) return;
    var rows = S.rows;
    var pending = rows.filter(function (c) { return (c.reviewStatus || "pending") === "pending" && !blockedRow(c); });
    var approved = rows.filter(function (c) { return c.reviewStatus === "approved" && !blockedRow(c); });
    var skipped = rows.filter(function (c) { return c.reviewStatus === "skipped" || blockedRow(c); });
    var j = S.job || {};
    var x = '<div class="rv">';
    x += '<div class="rv-top"><div><div class="rv-job">' + h(j.title || "Job " + S.jobId) + "</div>";
    x += '<div class="rv-jobsub">' + h([j.client, j.startDate ? "starts " + day(j.startDate) : ""].filter(Boolean).join(" · ")) + "</div></div>";
    x += '<div class="rv-count"><b>' + pending.length + "</b> to review<br><b>" + approved.length + "</b> approved</div></div>";
    x += jobDescription(j);
    x += '<div id="rv-find-host" style="margin:0 12px 12px"></div>';

    var tab = S.tab || (pending.length ? "people" : approved.length ? "messages" : "people");
    S.tab = tab;
    var msgWaiting = approved.filter(function (c) { return c.msgStatus !== "approved" && c.msgStatus !== "sent"; }).length;
    x += '<div class="rv-steps">' +
      '<button class="rv-step' + (tab === "people" ? " on" : "") + '" onclick="RV.tab(\'people\')"><b>1</b> People' + (pending.length ? ' <span class="rv-badge">' + pending.length + "</span>" : " ✓") + "</button>" +
      '<button class="rv-step' + (tab === "messages" ? " on" : "") + '" onclick="RV.tab(\'messages\')"' + (approved.length ? "" : " disabled") + '><b>2</b> Messages' + (approved.length ? (msgWaiting ? ' <span class="rv-badge">' + msgWaiting + "</span>" : " ✓") : "") + "</button>" +
      "</div>";

    if (tab === "messages") { x += drawMessages(approved); x += "</div>"; S.el.innerHTML = x; return; }

    if (!rows.length) x += '<div class="rv-empty">No one in this pipeline yet.</div>';
    else if (!pending.length) x += '<div class="rv-next">All reviewed. ' + (approved.length ? '<b>' + approved.length + ' approved.</b> <button class="rv-btn go" onclick="RV.tab(\'messages\')">Next: their messages →</button>' : "No one approved.") + "</div>";
    else {
      var ok = pending.filter(function (c) { return !(c.overlap && (c.overlap.status === "unchecked" || c.overlap.clientFlag === "maybe")); });
      if (ok.length > 1) x += '<div class="rv-bulk"><button class="rv-btn ghost" onclick="RV.approveAll()">Approve all ' + ok.length + "</button></div>";
    }

    x += sortRows(pending).map(card).join("");
    if (approved.length) x += '<div class="rv-sec">Approved · ' + approved.length + "</div>" + sortRows(approved).map(card).join("");
    if (skipped.length) {
      x += '<button class="rv-sec rv-toggle" onclick="RV.toggleSkipped()">' + (S.showSkipped ? "▾" : "▸") + " Skipped · " + skipped.length + "</button>";
      if (S.showSkipped) x += sortRows(skipped).map(card).join("");
    }
    x += "</div>";
    S.el.innerHTML = x;
    RV.find(document.getElementById("rv-find-host"), S.jobId);
  }

  var CH = { recruiter: "InMail from your Recruiter seat", personal: "Message from your personal LinkedIn (1st connection)" };
  function channel(c) { return c.liDegree === 1 ? "personal" : "recruiter"; }

  function drawMessages(approved) {
    var x = "";
    if (!approved.length) return '<div class="rv-empty">Approve people first.</div>';
    var draftable = approved.filter(function (c) { return c.msgStatus === "drafted" && c.msgDraft; });
    var waiting = approved.filter(function (c) { return !c.msgDraft && c.msgStatus !== "sent"; });
    x += '<div class="rv-next">Bella drafts each message in your style. Edit anything, then approve. Approved messages go out from your accounts, a few at a time.';
    if (draftable.length > 1) x += '<br><button class="rv-btn go" style="margin-top:10px" onclick="RV.approveAllMsgs()">Approve all ' + draftable.length + " messages</button>";
    x += "</div>";
    var ORDER = { drafted: 0, hold: 1, none: 2, approved: 3, sent: 4 };
    sortRows(approved).sort(function (a, b) { return (ORDER[a.msgStatus || "none"] || 0) - (ORDER[b.msgStatus || "none"] || 0); }).forEach(function (c) {
      var st = c.msgStatus || "none";
      x += '<article class="rv-card rv-msg-' + st + '"><div class="rv-head"><div class="rv-name">' + (c.publicLinkedinUrl ? '<a href="' + h(c.publicLinkedinUrl) + '" target="_blank" rel="noopener">' + h(c.name) + "</a>" : h(c.name)) + "</div>";
      x += '<span class="rv-pill ' + (st === "sent" ? "ok" : st === "approved" ? "ok" : st === "hold" ? "warn" : "grey") + '">' + ({ none: "Drafting", drafted: "Needs your OK", hold: "On hold", approved: "Approved, queued", sent: "Sent" }[st] || st) + "</span></div>";
      x += '<div class="rv-sub">' + CH[channel(c)] + "</div>";
      if (c.msgNote) x += '<div class="rv-ov warn" style="margin-top:10px"><b>Before sending</b><div>' + h(c.msgNote) + "</div></div>";
      if (!c.msgDraft) { x += '<div class="rv-empty" style="padding:16px 0">Bella is writing this one. It appears here in a few seconds.</div></article>'; return; }
      var locked = st === "approved" || st === "sent";
      if (c.msgSubject && channel(c) === "recruiter") x += '<label class="rv-lbl">Subject</label><input class="rv-in" id="rv-sub-' + c.id + '" value="' + h(c.msgSubject) + '"' + (locked ? " disabled" : "") + ">";
      x += '<label class="rv-lbl">Message</label><textarea class="rv-ta" id="rv-msg-' + c.id + '" rows="' + Math.max(7, Math.ceil(c.msgDraft.length / 40) + (c.msgDraft.match(/\n/g) || []).length) + '"' + (locked ? " disabled" : "") + ">" + h(c.msgDraft) + "</textarea>";
      x += '<div class="rv-act">';
      if (st === "sent") x += '<span class="rv-done ok">✓ Sent ' + ago(c.msgSentAt) + "</span>";
      else if (st === "approved") x += '<span class="rv-done ok">✓ Approved</span><button class="rv-btn ghost" onclick="RV.msg(' + c.id + ',\'drafted\')">Undo</button>';
      else x += '<button class="rv-btn go" onclick="RV.msg(' + c.id + ',\'approved\')">Approve message</button><button class="rv-btn" onclick="RV.msg(' + c.id + ',\'hold\')">Hold</button>';
      x += "</div></article>";
    });
    return x;
  }

  function saveMsg(c, status) {
    var body = { msgStatus: status };
    var ta = document.getElementById("rv-msg-" + c.id), sub = document.getElementById("rv-sub-" + c.id);
    if (ta && !ta.disabled && ta.value !== c.msgDraft) body.msgDraft = ta.value;
    if (sub && !sub.disabled && sub.value !== c.msgSubject) body.msgSubject = sub.value;
    var prev = { s: c.msgStatus, d: c.msgDraft, j: c.msgSubject };
    c.msgStatus = status; if (body.msgDraft != null) c.msgDraft = body.msgDraft; if (body.msgSubject != null) c.msgSubject = body.msgSubject;
    return apiFetch("sourcing/" + c.id, { method: "PUT", body: body }).catch(function (e) {
      c.msgStatus = prev.s; c.msgDraft = prev.d; c.msgSubject = prev.j;
      if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error");
      throw e;
    });
  }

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
    plain: plain, jobDescription: jobDescription, takeDrafts: takeDrafts,
    load: function (el, jobId) {
      if (S.jobId !== jobId) S.tab = null;
      S.el = el; S.jobId = jobId; S.onChange = null;
      el.innerHTML = '<div class="rv-empty">Loading…</div>';
      return apiFetch("sourcing/" + jobId).then(function (r) {
        S.rows = r.data || []; S.job = r.job || null; draw(); watchDrafts();
      }).catch(function (e) {
        el.innerHTML = '<div class="rv-empty">Couldn\'t load this pipeline. ' + h(e.message) + "</div>";
      });
    },
    // Draw from rows the host already fetched (desktop Sourcing Board).
    show: function (el, jobId, rows, job, onChange) {
      if (S.jobId !== jobId) S.tab = null;
      S.el = el; S.jobId = jobId; S.rows = rows || []; S.job = job || null; S.onChange = onChange || null; draw();
    },
    set: function (id, val) {
      var c = S.rows.find(function (x) { return x.id === id; });
      if (!c) return;
      var prev = c.reviewStatus;
      c.reviewStatus = val; draw(); if (S.onChange) S.onChange();
      apiFetch("sourcing/" + id, { method: "PUT", body: { reviewStatus: val } }).then(function () {
        watchDrafts();
        if (val !== "pending" && typeof showToast === "function") showToast((val === "approved" ? "Approved " : "Skipped ") + c.name);
      }).catch(function (e) {
        c.reviewStatus = prev; draw(); if (S.onChange) S.onChange();
        if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error");
      });
    },
    clientOk: function (id) {
      var c = S.rows.find(function (x) { return x.id === id; });
      if (!c) return;
      apiFetch("sourcing/" + id, { method: "PUT", body: { clientOk: true } }).then(function () {
        c.clientOk = true;
        if (c.overlap) {
          c.overlap.clientFlag = null;
          c.overlap.reasons = (c.overlap.reasons || []).map(function (r) { return /confirm before approving/.test(r) ? r.replace(/\. Could be part of current client (.*); confirm before approving\./, "; you confirmed this is not client $1.") : r; });
        }
        draw(); if (S.onChange) S.onChange();
      }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    tab: function (t) { S.tab = t; draw(); try { window.scrollTo(0, 0); } catch (e) {} },
    approveAll: function () {
      var ids = S.rows.filter(function (c) { return (c.reviewStatus || "pending") === "pending" && !blockedRow(c) && !(c.overlap && (c.overlap.status === "unchecked" || c.overlap.clientFlag === "maybe")); }).map(function (c) { return c.id; });
      ids.forEach(function (id) { RV.set(id, "approved"); });
    },
    msg: function (id, status) {
      var c = S.rows.find(function (x) { return x.id === id; });
      if (!c) return;
      saveMsg(c, status).then(function () {
        if (status === "approved" && typeof showToast === "function") showToast("Message approved for " + c.name);
      }).finally(draw);
    },
    approveAllMsgs: function () {
      var list = S.rows.filter(function (c) { return c.reviewStatus === "approved" && c.msgStatus === "drafted" && c.msgDraft; });
      Promise.all(list.map(function (c) { return saveMsg(c, "approved").catch(function () {}); })).then(function () {
        if (typeof showToast === "function") showToast("Approved " + list.length + " messages");
        draw();
      });
    },
    // Renders the Find people control into el for a job, with the latest request's status.
    find: function (el, jobId) {
      if (!el) return;
      el.innerHTML = findHtml(jobId, null);
      apiFetch("sourcing-requests", { jobId: jobId }).then(function (r) {
        el.innerHTML = findHtml(jobId, (r.data || [])[0] || null);
      }).catch(function () {});
    },
    findOpen: function (jobId) { var f = document.getElementById("rv-find-form-" + jobId); if (f) f.style.display = "block"; },
    findCancel: function (jobId) { var f = document.getElementById("rv-find-form-" + jobId); if (f) f.style.display = "none"; },
    findGo: function (jobId) {
      var mh = (document.getElementById("rv-find-mh-" + jobId) || {}).value || "";
      apiFetch("sourcing/" + jobId + "/find", { method: "POST", body: { mustHaves: mh } }).then(function (r) {
        var box = document.getElementById("rv-find-" + jobId);
        if (box) box.outerHTML = findHtml(jobId, r.request);
        if (typeof showToast === "function") showToast(r.existing ? "Already requested for this job" : "Search requested. You'll see people here when it's done.");
      }).catch(function (e) { if (typeof showToast === "function") showToast("Didn't save: " + e.message, "error"); });
    },
    toggleSkipped: function () { S.showSkipped = !S.showSkipped; draw(); },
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
    ".rv-empty{padding:28px 16px;text-align:center;color:#64748b}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
})();
