/* Job picker: every open job in one list, with what Bella is doing on it and one button.
   Used by the phone's Jobs tab and the desktop Sourcing Board before a job is picked.
   Needs apiFetch() from the host page. */
(function () {
  var S = { el: null, opts: {}, rows: [], q: "", timer: null };
  function h(s) { return s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  var CSS = ".jp{padding:12px 16px 24px;max-width:860px}.jp-q{width:100%;box-sizing:border-box;font:16px -apple-system,system-ui,sans-serif;padding:12px;border:1.5px solid #cfd8e3;border-radius:11px;background:#fff}" +
    ".jp-n{font-size:13px;color:#5b6b7a;margin:12px 2px 6px}.jp-row{display:flex;align-items:center;gap:12px;background:#fff;border:1px solid #e3e8ef;border-radius:12px;padding:12px 14px;margin-bottom:8px}" +
    ".jp-t{flex:1;min-width:0;cursor:pointer;background:none;border:0;padding:0;text-align:left;font:inherit;color:inherit}.jp-t b{display:block;font-size:16px;line-height:1.3}.jp-t span{display:block;font-size:13px;color:#5b6b7a;margin-top:2px}" +
    ".jp-hot{color:#b42318;font-weight:600}.jp-b{flex-shrink:0;min-height:44px;font:600 15px -apple-system,system-ui,sans-serif;padding:0 14px;border-radius:10px;border:1.5px solid #0b6b3a;background:#0b6b3a;color:#fff;cursor:pointer}" +
    ".jp-b.ghost{background:#fff;color:#0b3a5b;border-color:#cfd8e3}.jp-b:disabled{background:#eef1f5;border-color:#eef1f5;color:#5b6b7a;cursor:default}";
  function css() { if (document.getElementById("jp-css")) return; var s = document.createElement("style"); s.id = "jp-css"; s.textContent = CSS; document.head.appendChild(s); }

  /** Join open jobs with Bella's work. Extensions aren't roles to source, so they're left out. */
  function merge(jobs, pipes, busy) {
    var P = {}, B = {};
    (pipes || []).forEach(function (p) { P[p.job_id] = p; });
    (busy || []).forEach(function (b) { B[b.jobId] = b; });
    var RANK = { Urgent: 0, Hot: 1, Warm: 2, Cold: 3 };
    return (jobs || []).filter(function (j) { return !/^\s*extension/i.test(j.title || ""); }).map(function (j) {
      var p = P[j.id], b = B[j.id];
      return { id: j.id, title: j.title || "Job " + j.id, client: j.client || "", priority: j.priority || "", daysOpen: j.daysOpen,
        state: b ? "working" : p && p.to_review ? "review" : p ? "started" : "new", toReview: p ? p.to_review : 0, total: p ? p.total : 0 };
    }).sort(function (a, b) {
      var x = RANK[a.priority], y = RANK[b.priority];
      return (x == null ? 4 : x) - (y == null ? 4 : y) || (a.daysOpen == null ? 1e9 : a.daysOpen) - (b.daysOpen == null ? 1e9 : b.daysOpen);
    });
  }
  function filter(rows, q) {
    var words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter(function (r) { var t = ("#" + r.id + " " + r.title + " " + r.client).toLowerCase(); return words.every(function (w) { return t.indexOf(w) >= 0; }); });
  }

  function row(r) {
    var line = [h(r.client), "#" + r.id, r.daysOpen != null ? r.daysOpen + (r.daysOpen === 1 ? " day open" : " days open") : ""].filter(Boolean).join(" · ");
    if (/urgent|hot/i.test(r.priority)) line = '<i class="jp-hot" style="font-style:normal">' + h(r.priority) + "</i> · " + line;
    var btn = r.state === "working" ? '<button class="jp-b" disabled>Searching…</button>'
      : r.state === "review" ? '<button class="jp-b ghost" onclick="JP.review(' + r.id + ')">Review ' + r.toReview + "</button>"
      : r.state === "started" ? '<button class="jp-b ghost" onclick="JP.review(' + r.id + ')">Open list</button>'
      : '<button class="jp-b" onclick="JP.start(' + r.id + ',this)">Find people</button>';
    return '<div class="jp-row"><button class="jp-t" onclick="JP.open(' + r.id + ')"><b>' + h(r.title) + "</b><span>" + line + "</span></button>" + btn + "</div>";
  }
  function list() {
    var out = document.getElementById("jp-list"); if (!out) return;
    var rows = filter(S.rows, S.q);
    out.innerHTML = '<div class="jp-n">' + (S.q ? rows.length + " of " + S.rows.length + " open jobs" : S.rows.length + " open jobs, urgent first") + "</div>" +
      (rows.length ? rows.map(row).join("") : '<div class="jp-n">No open job matches. It may be on hold, covered or not in Bullhorn yet.</div>');
  }

  async function load() {
    var r = await Promise.all([
      apiFetch("jobs", { status: "Accepting Candidates" }),
      apiFetch("bella-pipelines").catch(function () { return { jobs: [] }; }),
      apiFetch("sourcing-engine/progress").catch(function () { return { jobs: [] }; }),
    ]);
    S.rows = merge(r[0].data, r[1].jobs, r[2].jobs);
    clearTimeout(S.timer);
    // Keep checking only while Bella is searching and this list is still on screen.
    if (S.rows.some(function (x) { return x.state === "working"; })) S.timer = setTimeout(function () { if (document.getElementById("jp-list")) load().then(list).catch(function () {}); }, 15000);
  }

  window.JP = {
    merge: merge, filter: filter,
    render: async function (el, opts) {
      css(); S.el = el; S.opts = opts || {};
      el.innerHTML = '<div class="jp"><input class="jp-q" type="search" placeholder="Find a job by title, client or number" aria-label="Find a job" value="' + h(S.q) + '" oninput="JP.search(this.value)"><div id="jp-list"><div class="jp-n">Loading jobs…</div></div></div>';
      try { await load(); list(); }
      catch (e) { var out = document.getElementById("jp-list"); if (out) out.innerHTML = '<div class="jp-n">Couldn\'t load jobs. ' + h(e.message) + "</div>"; }
    },
    search: function (q) { S.q = q; list(); },
    open: function (id) { var r = S.rows.find(function (x) { return x.id === id; }); if (S.opts.onOpen) S.opts.onOpen(id, r); },
    review: function (id) { var r = S.rows.find(function (x) { return x.id === id; }); (S.opts.onReview || S.opts.onOpen || function () {})(id, r); },
    start: function (id, btn) {
      btn.disabled = true; btn.textContent = "Starting…";
      return apiFetch("sourcing/" + id + "/find", { method: "POST", body: {} }).then(function () {
        if (typeof showToast === "function") showToast("Bella's on it");
        return load().then(list);
      }).catch(function (e) { btn.disabled = false; btn.textContent = "Find people"; if (typeof showToast === "function") showToast("Didn't start: " + e.message, "error"); });
    },
  };
})();
