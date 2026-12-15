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
    unchecked: { cls: "grey", label: "Not checked yet", note: "Overlap check hasn't run. Approve unlocks after it does." },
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

    if (!rows.length) x += '<div class="rv-empty">No one in this pipeline yet.</div>';
    else if (!pending.length) x += '<div class="rv-empty">All reviewed. ' + (approved.length ? approved.length + " approved and ready for messages." : "No one approved.") + "</div>";

    x += sortRows(pending).map(card).join("");
    if (approved.length) x += '<div class="rv-sec">Approved · ' + approved.length + "</div>" + sortRows(approved).map(card).join("");
    if (skipped.length) {
      x += '<button class="rv-sec rv-toggle" onclick="RV.toggleSkipped()">' + (S.showSkipped ? "▾" : "▸") + " Skipped · " + skipped.length + "</button>";
      if (S.showSkipped) x += sortRows(skipped).map(card).join("");
    }
    x += "</div>";
    S.el.innerHTML = x;
  }

  var RV = {
    load: function (el, jobId) {
      S.el = el; S.jobId = jobId; S.onChange = null;
      el.innerHTML = '<div class="rv-empty">Loading…</div>';
      return apiFetch("sourcing/" + jobId).then(function (r) {
        S.rows = r.data || []; S.job = r.job || null; draw();
      }).catch(function (e) {
        el.innerHTML = '<div class="rv-empty">Couldn\'t load this pipeline. ' + h(e.message) + "</div>";
      });
    },
    // Draw from rows the host already fetched (desktop Sourcing Board).
    show: function (el, jobId, rows, job, onChange) {
      S.el = el; S.jobId = jobId; S.rows = rows || []; S.job = job || null; S.onChange = onChange || null; draw();
    },
    set: function (id, val) {
      var c = S.rows.find(function (x) { return x.id === id; });
      if (!c) return;
      var prev = c.reviewStatus;
      c.reviewStatus = val; draw(); if (S.onChange) S.onChange();
      apiFetch("sourcing/" + id, { method: "PUT", body: { reviewStatus: val } }).then(function () {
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
    toggleSkipped: function () { S.showSkipped = !S.showSkipped; draw(); },
    // Small list of jobs waiting on review, for home screens.
    summary: function () { return apiFetch("sourcing-review").then(function (r) { return r.data || []; }); },
  };
  window.RV = RV;

  var css = ".rv{max-width:760px;margin:0 auto;padding:12px 0 24px;font-size:15px;color:#0f172a}" +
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
    ".rv-emp{margin-top:8px;font-size:14px;color:#0f172a}.rv-empd{color:#64748b}.rv-tag{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;margin-right:4px;vertical-align:1px}.rv-tag.comp{background:#ede9fe;color:#5b21b6}.rv-tag.cons{background:#dcfce7;color:#166534}.rv-tag.fte{background:#dbeafe;color:#1e40af}.rv-tag.grey{background:#eef2f6;color:#475569}.rv-tag.warn{background:#fef3c7;color:#92400e}.rv-links{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:14px;font-size:14px;font-weight:600}.rv-links a{color:#176087;text-decoration:none;padding:6px 0}.rv-links a:hover{text-decoration:underline}.rv-retry{margin-top:6px;font-weight:600;color:#166534}.rv-stale{font-style:normal;font-size:12px;color:#b45309;font-weight:600}.rv-when{font-size:11px;opacity:.75;margin-top:4px}" +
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
