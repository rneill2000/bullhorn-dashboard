/* Reply Desk page: every LinkedIn and Recruiter reply since Dec 15, sorted into who acts next. */
(function () {
  var _rd = null;
  var COL_STYLE = {
    needs_you: { bg: "#fff7ed", border: "#fdba74", head: "#9a3412" },
    handling: { bg: "#eff6ff", border: "#bfdbfe", head: "#176087" },
    waiting: { bg: "#f8fafc", border: "#e2e8f0", head: "#475569" },
    closed: { bg: "#f8fafc", border: "#e2e8f0", head: "#94a3b8" },
  };
  function ago(iso) {
    if (!iso) return "";
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 60) return m + "m ago";
    if (m < 1440) return Math.round(m / 60) + "h ago";
    return Math.round(m / 1440) + "d ago";
  }
  function card(t) {
    var src = t.source === "recruiter" ? "Recruiter" : "LinkedIn";
    var h = '<div style="background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-bottom:8px;cursor:pointer" onclick="rdOpen(' + t.id + ')">';
    h += '<div style="display:flex;justify-content:space-between;gap:8px"><strong style="font-size:13px">' + esc(t.name) + '</strong><span style="font-size:11px;color:#94a3b8;white-space:nowrap">' + esc(ago(t.last_at)) + '</span></div>';
    h += '<div style="font-size:11px;color:#64748b;margin:2px 0 4px">' + src + (t.candidate_id ? ' · <a href="#" onclick="event.stopPropagation();openDetail(' + t.candidate_id + ',{});return false">Bullhorn #' + t.candidate_id + '</a>' : ' · not in Bullhorn') + '</div>';
    if (t.reason) h += '<div style="font-size:11px;font-weight:600;color:#c2410c;margin-bottom:4px">' + esc(t.reason) + '</div>';
    h += '<div style="font-size:12px;color:#334155;line-height:1.35;max-height:52px;overflow:hidden">' + esc(t.last_text || "") + '</div>';
    h += '<div id="rd-thread-' + t.id + '" style="display:none;margin-top:8px;border-top:1px solid #f1f5f9;padding-top:8px"></div>';
    if (t.column_key !== "closed") h += '<div style="text-align:right;margin-top:6px"><button class="btn-export" style="font-size:11px;padding:2px 8px" onclick="event.stopPropagation();rdClose(' + t.id + ')">Close</button></div>';
    return h + '</div>';
  }
  window.renderReplyDesk = function () {
    return '<div id="rd-root"><div style="padding:32px;text-align:center"><span class="loading-spinner"></span> Loading Reply Desk...</div></div>';
  };
  window.rdLoad = function () {
    apiFetch("reply-desk").then(function (r) {
      _rd = r;
      var h = '<div style="font-size:12px;color:#64748b;margin-bottom:12px">LinkedIn and Recruiter replies since ' + new Date(r.since).toLocaleDateString() + '. ' +
        (r.autoReplyOn ? 'Claude answers routine replies; anything else lands in Needs you.' : 'Auto-replies are off, so every candidate reply lands in Needs you.') + '</div>';
      h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;align-items:start">';
      r.columns.forEach(function (c) {
        var s = COL_STYLE[c] || COL_STYLE.waiting, items = r.board[c] || [];
        h += '<div style="background:' + s.bg + ';border:1px solid ' + s.border + ';border-radius:10px;padding:10px">';
        h += '<div style="font-weight:700;color:' + s.head + ';font-size:13px;margin-bottom:8px">' + esc(r.labels[c]) + ' <span style="font-weight:500">(' + items.length + ')</span></div>';
        h += items.length ? items.map(card).join("") : '<div style="font-size:12px;color:#94a3b8;padding:8px 2px">Nothing here.</div>';
        h += '</div>';
      });
      h += '</div>';
      var root = document.getElementById("rd-root");
      if (root) root.innerHTML = h;
    }).catch(function (e) {
      var root = document.getElementById("rd-root");
      if (root) root.innerHTML = '<div style="padding:24px;color:#dc2626">Could not load the Reply Desk: ' + esc(e.message) + '</div>';
    });
  };
  window.rdOpen = function (id) {
    var box = document.getElementById("rd-thread-" + id);
    if (!box) return;
    if (box.style.display === "block") { box.style.display = "none"; return; }
    box.style.display = "block";
    box.innerHTML = '<span class="loading-spinner"></span>';
    apiFetch("reply-desk/" + id).then(function (r) {
      box.innerHTML = (r.messages || []).map(function (m) {
        return '<div style="font-size:12px;margin-bottom:6px"><strong>' + esc(m.sender) + '</strong> <span style="color:#94a3b8">' + esc(m.when_raw || "") + '</span><div style="white-space:pre-wrap">' + esc(m.text) + '</div></div>';
      }).join("") || '<div style="font-size:12px;color:#94a3b8">No messages saved.</div>';
    });
  };
  window.rdClose = function (id) {
    apiFetch("reply-desk/" + id + "/close", { method: "POST", body: { closed: true } }).then(window.rdLoad);
  };
})();
