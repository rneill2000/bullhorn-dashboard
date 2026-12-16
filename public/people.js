/* Everyone Bella has seen: search them, open their LinkedIn, or download the lot as a spreadsheet. Needs apiFetch(). */
(function () {
  var S = { q: "", t: null, n: 0 };
  function h(s) { return s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function d(v) { var x = v && new Date(v); return x && !isNaN(x) ? (x.getMonth() + 1) + "/" + x.getDate() + "/" + String(x.getFullYear()).slice(2) : ""; }
  function row(p) {
    var name = /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(p.url || "") ? '<a href="' + h(p.url) + '" target="_blank" rel="noopener" style="color:#0E2E47">' + h(p.name || "Name hidden") + " ↗</a>" : h(p.name || "Name hidden");
    var line = [p.title, p.company, p.location].filter(Boolean).join(" · "), epic = p.certs || p.main_app;
    return '<div style="background:#fff;border:1px solid #e3e8ef;border-radius:12px;padding:14px;margin-bottom:8px"><div style="font-weight:700;font-size:16px">' + name + '</div><div style="color:#475569;font-size:14px;margin-top:2px">' + h(line) + "</div>" +
      (epic ? '<div style="font-size:14px;margin-top:6px">Epic: ' + h(epic) + "</div>" : "") + (p.summary ? '<div style="font-size:14px;margin-top:6px;line-height:1.45">' + h(p.summary) + "</div>" : "") +
      '<div style="color:#64748b;font-size:13px;margin-top:8px">' + h([(p.jobs || []).length ? "Seen for " + p.jobs.map(function (j) { return "#" + j; }).join(", ") : "", p.profile_read ? "Profile read " + d(p.profile_read) : "Skimmed " + d(p.last_seen)].filter(Boolean).join(" · ")) + "</div></div>";
  }
  function load() {
    var mine = ++S.n, out = document.getElementById("pp-list"); if (!out) return;
    apiFetch("people", { q: S.q }).then(function (r) {
      if (mine !== S.n || !document.getElementById("pp-list")) return;
      out.innerHTML = '<div style="color:#5b6b7a;font-size:14px;margin:12px 2px 8px">' + r.total.toLocaleString() + (r.total === 1 ? " person" : " people") + (r.total > 50 ? ", showing 50" : "") + "</div>" + (r.people.map(row).join("") || "");
      var a = document.getElementById("pp-dl"); if (a) a.href = "/api/people.csv" + (S.q ? "?q=" + encodeURIComponent(S.q) : "");
    }).catch(function (e) { if (mine === S.n) out.innerHTML = '<div style="padding:16px">Couldn\'t load people. ' + h(e.message) + "</div>"; });
  }
  window.PP = {
    row: row,
    render: function (el) {
      el.innerHTML = '<div style="padding:12px 16px 24px;max-width:860px"><input type="search" aria-label="Search people" placeholder="Search by skill, title, company or place" value="' + h(S.q) + '" oninput="PP.q(this.value)" style="width:100%;box-sizing:border-box;font:16px -apple-system,system-ui,sans-serif;padding:12px;border:1.5px solid #cfd8e3;border-radius:11px;background:#fff">' +
        '<a id="pp-dl" href="/api/people.csv" style="display:flex;align-items:center;min-height:44px;color:#176087;font-weight:600;text-decoration:none">Download as a spreadsheet</a><div id="pp-list">Loading…</div></div>';
      load();
    },
    q: function (v) { S.q = v.trim(); clearTimeout(S.t); S.t = setTimeout(load, 250); },
  };
})();
