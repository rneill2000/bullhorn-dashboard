/* Reply Desk: one question first — who needs Rachel right now? Everything else is a tab away. */
(function () {
  var _rd = null;
  var _tab = "needs_you";
  var _open = {};

  var CSS = '' +
    '.rd-wrap{max-width:880px}' +
    '.rd-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:4px}' +
    '.rd-big{font-size:22px;font-weight:700;color:#0f172a}' +
    '.rd-sub{font-size:12px;color:#64748b;margin-bottom:16px}' +
    '.rd-tabs{display:flex;gap:4px;border-bottom:1px solid #e2e8f0;margin-bottom:14px;overflow-x:auto}' +
    '.rd-tab{background:none;border:none;border-bottom:2px solid transparent;padding:8px 12px;font:inherit;font-size:13px;color:#64748b;cursor:pointer;white-space:nowrap}' +
    '.rd-tab.on{color:#176087;border-bottom-color:#176087;font-weight:600}' +
    '.rd-count{display:inline-block;min-width:18px;padding:0 6px;margin-left:6px;border-radius:9px;background:#f1f5f9;color:#475569;font-size:11px;line-height:18px;text-align:center}' +
    '.rd-tab.on .rd-count{background:#176087;color:#fff}' +
    '.rd-tab.hot .rd-count{background:#ea580c;color:#fff}' +
    '.rd-row{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-bottom:10px}' +
    '.rd-row.hot{border-left:4px solid #ea580c}' +
    '.rd-top{display:flex;gap:12px;align-items:flex-start}' +
    '.rd-av{flex:0 0 36px;height:36px;border-radius:50%;background:#e0f2fe;color:#176087;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center}' +
    '.rd-main{flex:1;min-width:0}' +
    '.rd-name{font-weight:600;font-size:14px;color:#0f172a}' +
    '.rd-meta{font-size:12px;color:#64748b;margin-top:1px}' +
    '.rd-reason{display:inline-block;margin-top:6px;font-size:12px;font-weight:600;color:#c2410c;background:#fff7ed;border-radius:6px;padding:2px 8px}' +
    '.rd-quote{margin-top:8px;font-size:13px;color:#334155;line-height:1.45;border-left:3px solid #e2e8f0;padding-left:10px;white-space:pre-wrap;word-break:break-word}' +
    '.rd-when{font-size:12px;color:#94a3b8;white-space:nowrap}' +
    '.rd-actions{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}' +
    '.rd-btn{padding:7px 14px;border-radius:8px;border:1px solid #e2e8f0;background:#fff;color:#334155;font:inherit;font-size:13px;font-weight:500;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}' +
    '.rd-btn:hover{background:#f8fafc;border-color:#cbd5e1}' +
    '.rd-btn.primary{background:#176087;border-color:#176087;color:#fff}' +
    '.rd-btn.primary:hover{background:#124d6c}' +
    '.rd-thread{margin-top:12px;border-top:1px solid #f1f5f9;padding-top:10px}' +
    '.rd-msg{margin-bottom:10px;font-size:13px}' +
    '.rd-msg b{color:#0f172a}' +
    '.rd-msg.me b{color:#176087}' +
    '.rd-msg span{color:#94a3b8;font-size:11px;margin-left:6px}' +
    '.rd-msg div{white-space:pre-wrap;margin-top:2px;line-height:1.45}' +
    '.rd-empty{text-align:center;padding:48px 16px;color:#64748b}' +
    '.rd-empty b{display:block;font-size:16px;color:#0f172a;margin-bottom:4px}' +
    '@media(max-width:600px){.rd-big{font-size:19px}.rd-row{padding:12px}.rd-btn{min-height:44px;padding:10px 14px;font-size:14px;flex:1 1 auto;justify-content:center}.rd-actions .primary{flex-basis:100%}}';

  var CSS2 = ".rd-draft{margin:10px 0 4px;padding:10px;border-radius:10px;background:#f3f7f5;border:1px solid #d6e6dd}" +
    ".rd-draft textarea{width:100%;box-sizing:border-box;font:15px/1.4 -apple-system,system-ui,sans-serif;padding:10px;border:1px solid #c9d6cf;border-radius:8px;resize:vertical;background:#fff}" +
    ".rd-flag{font-size:13px;color:#7a5200;background:#fff4dc;border-radius:6px;padding:6px 8px;margin-bottom:8px}.rd-flag.no{color:#8a1c1c;background:#fde8e8}" +
    ".rd-sent{color:#0b6b3a;font-weight:600}";
  function ensureCss() {
    if (document.getElementById("rd-css")) return;
    var st = document.createElement("style");
    st.id = "rd-css"; st.textContent = CSS + CSS2;
    document.head.appendChild(st);
  }
  function ago(iso) {
    if (!iso) return "";
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    if (m < 1440) return Math.round(m / 60) + " hr ago";
    var d = Math.round(m / 1440);
    return d === 1 ? "yesterday" : d + " days ago";
  }
  function initials(name) {
    var p = String(name || "").split(",")[0].trim().split(/\s+/);
    return ((p[0] || "")[0] || "").toUpperCase() + ((p.length > 1 ? p[p.length - 1][0] : "") || "").toUpperCase();
  }
  function cleanName(name) { return String(name || "").split(",")[0].trim(); }
  function threadUrl(t) {
    // Unipile ids carry an inbox prefix ("CLASSIC_2-...", "RECRUITER_2-...") that LinkedIn's own URLs don't have.
    // Recruiter chats aren't in personal messaging, so they open the Recruiter inbox.
    var id = String(t.thread_id || "");
    if (t.source === "linkedin" && id && !/^RECRUITER/.test(id)) return "https://www.linkedin.com/messaging/thread/" + encodeURIComponent(id.replace(/^CLASSIC_/, "")) + "/";
    return "https://www.linkedin.com/talent/inbox";
  }
  var ACTION_WORD = { needs_you: "Reply on LinkedIn", handling: "View on LinkedIn", waiting: "View on LinkedIn", closed: "View on LinkedIn" };

  // Bella's draft for people who need you: edit if you want, tap Send, it goes from your LinkedIn seat.
  var _drafts = {};
  function draftBox(t) {
    var d = _drafts[t.id];
    if (!d || d.loading) return '<div class="rd-draft"><div class="rd-meta">Bella is drafting a reply…</div></div>';
    if (d.error) return '<div class="rd-draft"><div class="rd-meta">Couldn\'t draft: ' + esc(d.error) + ' <a href="#" onclick="rdDraft(' + t.id + ',true);return false">Try again</a></div></div>';
    if (d.sent) return '<div class="rd-draft rd-sent">Sent ✓</div>';
    var h = '<div class="rd-draft">';
    if (d.fit === "no") h += '<div class="rd-flag no">Not a target: ' + esc(d.fitWhy || "") + '</div>';
    else if (d.flags && d.flags.length) h += '<div class="rd-flag">' + esc(d.flags.join(" · ")) + '</div>';
    h += '<textarea id="rd-draft-' + t.id + '" rows="5">' + esc(d.draft || "") + '</textarea>';
    h += '<div class="rd-actions"><button class="rd-btn primary" id="rd-send-' + t.id + '" onclick="rdSend(' + t.id + ')">Send</button>';
    h += '<button class="rd-btn" onclick="rdDraft(' + t.id + ',true)">New draft</button></div></div>';
    return h;
  }

  function row(t) {
    var hot = t.column_key === "needs_you";
    var src = t.source === "recruiter" ? "Recruiter InMail" : "LinkedIn message";
    var h = '<div class="rd-row' + (hot ? ' hot' : '') + '">';
    h += '<div class="rd-top"><div class="rd-av">' + esc(initials(t.name)) + '</div><div class="rd-main">';
    h += '<div style="display:flex;justify-content:space-between;gap:8px"><div class="rd-name">' + esc(cleanName(t.name)) + '</div><div class="rd-when">' + esc(ago(t.last_at)) + '</div></div>';
    h += '<div class="rd-meta">' + src + (t.person || t.candidate_id ? '' : ' · not in Bullhorn yet') + '</div>';
    if (hot && t.reason) h += '<div class="rd-reason">' + esc(t.reason) + '</div>';
    if (t.last_text) h += '<div class="rd-quote">' + esc(t.last_text.length > 280 ? t.last_text.slice(0, 280) + "…" : t.last_text) + '</div>';
    if (t.person && window.RV && (hot || _open[t.id])) h += RV.about(t.person);
    if (hot) h += draftBox(t);
    h += '<div class="rd-actions">';
    h += '<a class="rd-btn' + (hot ? '' : ' primary') + '" href="' + threadUrl(t) + '" target="_blank" rel="noopener">' + (hot ? 'Open in LinkedIn' : ACTION_WORD[t.column_key]) + '</a>';
    h += '<button class="rd-btn" onclick="rdToggle(' + t.id + ')">' + (_open[t.id] ? 'Hide conversation' : 'Show conversation') + '</button>';
    if (t.candidate_id) h += '<button class="rd-btn" onclick="rdRecord(' + t.candidate_id + ')">Bullhorn record</button>';
    if (t.column_key !== "closed") h += '<button class="rd-btn" onclick="rdDone(' + t.id + ')">Done</button>';
    else h += '<button class="rd-btn" onclick="rdReopen(' + t.id + ')">Reopen</button>';
    h += '</div>';
    h += '<div class="rd-thread" id="rd-thread-' + t.id + '" style="display:' + (_open[t.id] ? 'block' : 'none') + '"></div>';
    return h + '</div></div></div>';
  }

  function draw() {
    var root = document.getElementById("rd-root");
    if (!root || !_rd) return;
    var b = _rd.board, n = (b.needs_you || []).length;
    var h = '<div class="rd-wrap">';
    h += '<div class="rd-head"><div class="rd-big">' + (n ? n + (n === 1 ? ' person needs' : ' people need') + ' you' : 'You\'re caught up') + '</div>';
    h += '<button class="rd-btn" onclick="rdLoad()">Refresh</button></div>';
    h += '<div class="rd-sub">LinkedIn and Recruiter replies since ' + new Date(_rd.since).toLocaleDateString("en-US", { month: "short", day: "numeric" }) +
      (_rd.lastChecked ? ' · inboxes last checked ' + ago(_rd.lastChecked) : ' · inboxes not checked yet') + '</div>';
    h += '<div class="rd-tabs">';
    _rd.columns.forEach(function (c) {
      var cnt = (b[c] || []).length;
      h += '<button class="rd-tab' + (_tab === c ? ' on' : '') + (c === "needs_you" && cnt && _tab !== c ? ' hot' : '') + '" onclick="rdTab(\'' + c + '\')">' + esc(_rd.labels[c]) + '<span class="rd-count">' + cnt + '</span></button>';
    });
    h += '</div>';
    var items = b[_tab] || [];
    if (!items.length) {
      var EMPTY = {
        needs_you: ["Nobody's waiting on you.", "New replies show up here the moment they need a human."],
        handling: ["Nothing in progress.", _rd.autoReplyOn ? "Routine replies Claude is answering show up here." : "Auto-replies are off, so every reply goes to Needs you."],
        waiting: ["No open threads.", "People you've messaged who haven't answered yet show up here."],
        closed: ["Nothing closed yet.", "Conversations you mark Done land here."],
      }[_tab];
      h += '<div class="rd-empty"><b>' + EMPTY[0] + '</b>' + EMPTY[1] + '</div>';
    } else {
      h += items.map(row).join("");
    }
    root.innerHTML = h + '</div>';
    Object.keys(_open).forEach(function (id) { if (_open[id]) fillThread(id); });
    ((_rd.board && _rd.board.needs_you) || []).forEach(function (t) { if (!_drafts[t.id]) window.rdDraft(t.id); });
  }

  function fillThread(id) {
    var box = document.getElementById("rd-thread-" + id);
    if (!box) return;
    box.innerHTML = '<span class="loading-spinner"></span>';
    apiFetch("reply-desk/" + id).then(function (r) {
      box.innerHTML = (r.messages || []).map(function (m) {
        var me = /^Rachel Neill/.test(m.sender || "");
        return '<div class="rd-msg' + (me ? ' me' : '') + '"><b>' + esc(me ? "You" : cleanName(m.sender)) + '</b><span>' + esc(m.when_raw || "") + '</span><div>' + esc(m.text) + '</div></div>';
      }).join("") || '<div class="rd-meta">No messages saved.</div>';
    }).catch(function (e) { box.innerHTML = '<div class="rd-meta">Could not load: ' + esc(e.message) + '</div>'; });
  }

  window.renderReplyDesk = function () {
    ensureCss();
    return '<div id="rd-root"><div style="padding:32px;text-align:center"><span class="loading-spinner"></span> Loading…</div></div>';
  };
  window.rdLoad = function () {
    ensureCss();
    apiFetch("reply-desk").then(function (r) { _rd = r; draw(); }).catch(function (e) {
      var root = document.getElementById("rd-root");
      if (root) root.innerHTML = '<div class="rd-empty"><b>Couldn\'t load the Reply Desk.</b>' + esc(e.message) + '</div>';
    });
  };
  window.rdRecord = function (id) {
    if (typeof openCandidate === "function") return openCandidate(id);   // phone view
    if (typeof openDetail === "function") return openDetail(id, {});     // desktop
  };
  // A text alert links to /m#replies-<id>: open that person straight away.
  window.rdFocus = function (id) { _tab = "needs_you"; _open[id] = true; };
  window.rdDraft = function (id, force) {
    if (_drafts[id] && _drafts[id].loading) return;
    if (_drafts[id] && !force) return;
    _drafts[id] = { loading: true }; draw();
    apiFetch("reply-bot/draft", { method: "POST", body: { threadPk: id, force: !!force } })
      .then(function (r) { _drafts[id] = r; }).catch(function (e) { _drafts[id] = { error: e.message }; }).then(draw);
  };
  window.rdSend = function (id) {
    var d = _drafts[id]; var ta = document.getElementById("rd-draft-" + id); var btn = document.getElementById("rd-send-" + id);
    if (!d || !ta || !ta.value.trim()) return;
    var t = ((_rd.board && _rd.board.needs_you) || []).find(function (x) { return x.id === id; }) || {};
    btn.disabled = true; btn.textContent = "Sending…"; d.draft = ta.value;
    apiFetch("reply-bot/send", { method: "POST", body: { chatId: d.chatId, text: ta.value.trim(), threadPk: id, name: t.name } })
      .then(function () { d.sent = true; draw(); setTimeout(window.rdLoad, 1500); })
      .catch(function (e) { btn.disabled = false; btn.textContent = "Send"; alertBox(e.message); });
  };
  function alertBox(msg) { var el = document.getElementById("rd-root"); if (el) el.insertAdjacentHTML("afterbegin", '<div class="rd-flag no">Not sent: ' + esc(msg) + '</div>'); }
  window.rdThreadUrl = threadUrl;
  window.rdTab = function (c) { _tab = c; draw(); };
  window.rdToggle = function (id) { _open[id] = !_open[id]; draw(); };
  window.rdDone = function (id) { apiFetch("reply-desk/" + id + "/close", { method: "POST", body: { closed: true } }).then(window.rdLoad); };
  window.rdReopen = function (id) { apiFetch("reply-desk/" + id + "/close", { method: "POST", body: { closed: false } }).then(window.rdLoad); };
})();
