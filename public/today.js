/* Today: one list of only what needs Rachel, each action on the card.
   Order: urgent calls to claim → replies (Bella's draft + Send) → lists to review → Bella's questions → done.
   Talk to Bella from the box at the bottom. Everything else lives under Jobs, Search and More. */
(function () {
  var S = { drafts: {}, data: null, loading: false, pick: {}, groups: [] };
  var CSS = "" +
    "#main .td-wrap{max-width:720px;margin:0 auto}.td-row{display:flex;align-items:center;gap:12px;margin:8px 12px;padding:12px 12px 12px 16px;border-radius:14px;background:#fff;box-shadow:0 1px 3px rgba(15,35,55,.12)}.td-row>div{flex:1;min-width:0}.td-row button{flex-shrink:0;min-height:48px;font:600 16px -apple-system,system-ui,sans-serif;padding:0 18px;border-radius:12px;border:0;background:#0b6b3a;color:#fff}.td-row button:disabled{opacity:.6}.td-row.send{background:#dcfce7}.td-sec{padding:18px 16px 2px;font-size:15px;font-weight:700;color:#334155}" +
    ".td-head{padding:16px 16px 4px;font-size:22px;font-weight:700}.td-sub{padding:0 16px 10px;color:#5b6b7a;font-size:14px}" +
    ".td-card{margin:10px 12px;padding:14px;border-radius:14px;background:#fff;box-shadow:0 1px 3px rgba(15,35,55,.12)}" +
    ".td-card.hot{border-left:5px solid #c2410c}.td-k{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#5b6b7a;margin-bottom:6px}" +
    ".td-name{font-size:17px;font-weight:700}.td-meta{font-size:13px;color:#5b6b7a;margin-top:2px}" +
    ".td-quote{margin:10px 0;padding:10px 12px;background:#f2f4f7;border-radius:10px;font-size:15px;line-height:1.4}" +
    ".td-card textarea{width:100%;box-sizing:border-box;font:16px/1.4 -apple-system,system-ui,sans-serif;padding:10px;border:1.5px solid #cfd8e3;border-radius:10px;resize:vertical}" +
    ".td-flag{font-size:13px;color:#7a5200;background:#fff4dc;border-radius:8px;padding:6px 9px;margin:8px 0}.td-flag.no{color:#8a1c1c;background:#fde8e8}" +
    ".td-btns{display:flex;gap:8px;margin-top:10px}.td-btns button,.td-btns a{flex:1;font:600 16px -apple-system,system-ui,sans-serif;padding:13px 0;border-radius:11px;border:1.5px solid #cfd8e3;background:#fff;color:#0b3a5b;text-align:center;text-decoration:none}" +
    ".td-btns .go{background:#0b6b3a;border-color:#0b6b3a;color:#fff}.td-btns .call{background:#c2410c;border-color:#c2410c;color:#fff}" +
    ".td-done{padding:40px 20px;text-align:center;color:#5b6b7a;font-size:16px}" +
    ".td-ask{position:sticky;bottom:0;background:#f7f9fb;padding:10px 12px 12px;border-top:1px solid #e3e8ef;display:flex;gap:8px}" +
    ".td-ask input{flex:1;font:16px -apple-system,system-ui,sans-serif;padding:12px;border:1.5px solid #cfd8e3;border-radius:11px}" +
    ".td-ask button{font:600 16px -apple-system,system-ui,sans-serif;padding:0 16px;border-radius:11px;border:0;background:#0b3a5b;color:#fff}" +
    ".td-sent{color:#0b6b3a;font-weight:700;padding:6px 0}" +
    ".td-mini{font:600 14px -apple-system,system-ui,sans-serif;padding:9px 12px;border-radius:10px;border:1px solid #d5dce4;background:#fff;color:#1f2d3a;flex-shrink:0}" +
    ".td-alt{display:flex;align-items:center;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid #eef1f5;font-size:14px;color:#5b6b7a}.td-alt span{flex:1;min-width:0;overflow-wrap:anywhere}.td-alt button{font:600 14px -apple-system,system-ui,sans-serif;padding:9px 12px;border-radius:10px;border:1px solid #d5dce4;background:#fff;color:#1f2d3a;flex-shrink:0}";

  function css() { if (!document.getElementById("td-css")) { var s = document.createElement("style"); s.id = "td-css"; s.textContent = CSS; document.head.appendChild(s); } }
  function e(s) { return window.esc ? window.esc(s) : String(s == null ? "" : s); }
  function first(n) { return String(n || "").split(",")[0].trim(); }

  async function load() {
    var r = await Promise.all([
      apiFetch("reply-desk").catch(function () { return {}; }),
      apiFetch("reply-bot/calls").catch(function () { return { calls: [] }; }),
      window.RV ? RV.summary().catch(function () { return []; }) : Promise.resolve([]),
      apiFetch("sourcing-requests").catch(function () { return { data: [] }; }),
      apiFetch("jobs/not-started").catch(function () { return { jobs: [] }; }),
      apiFetch("sourcing-engine/progress").catch(function () { return { jobs: [] }; }),
      apiFetch("bella-pipelines").catch(function () { return { jobs: [] }; }),
      apiFetch("agent/awaiting").catch(function () { return { tasks: [] }; }),
      apiFetch("agent/notes").catch(function () { return { notes: [] }; }),
      apiFetch("bullhorn-log").catch(function () { return { asks: [] }; }),
      apiFetch("agent/job-news").catch(function () { return { news: [] }; }),
      apiFetch("resumes").catch(function () { return { resumes: [] }; }),
      apiFetch("free-soon").catch(function () { return { people: [] }; }),
      apiFetch("network-signups").catch(function () { return { signups: [] }; }),
      apiFetch("firm-watch").catch(function () { return { firms: [] }; }),
    ]);
    S.data = {
      replies: (r[0].board && r[0].board.needs_you) || [],
      calls: r[1].calls || [],
      lists: (r[2] || []).filter(function (j) { return j.pending > 0; }),
      asks: (r[3].data || []).filter(function (x) { return x.status === "failed"; }),
      working: (r[3].data || []).filter(function (x) { return x.status === "queued" || x.status === "running"; }),
      jobs: r[4].jobs || [],
      busy: r[5].jobs || [],
      pipes: r[6].jobs || [],
      ready: (r[6].jobs || []).filter(function (p) { return p.ready > 0; }),
      tasks: r[7].tasks || [],
      notes: (r[8].notes || []).filter(function (x) { return x.kind === "screen"; }).slice(0, 5),
      same: (r[9].asks || []).filter(function (q) { return q.choices.length; }),
      news: r[10].news || [],
      resumes: (r[11].resumes || []).filter(function (x) { return Date.now() - new Date(x.at) < 3 * 864e5; }).slice(0, 6),
      free: (r[12].people || []).slice(0, 8),
      joined: (r[13].signups || []).filter(function (x) { return x.state !== "added"; }).slice(0, 10),
      firms: (r[14] && r[14].firms) || [],
    };
    S.data.replies.forEach(function (t) { if (!S.drafts[t.id]) draft(t.id); });
  }

  function draft(id, force) {
    if (S.drafts[id] && !force) return;
    S.drafts[id] = { loading: true };
    apiFetch("reply-bot/draft", { method: "POST", body: { threadPk: id, force: !!force } })
      .then(function (d) {
        if (d && d.closed) { S.data.replies = S.data.replies.filter(function (t) { return t.id !== id; }); delete S.drafts[id]; return; }
        S.drafts[id] = d;
      }).catch(function (err) { S.drafts[id] = { error: err.message }; }).then(paint);
  }

  var KIND = { email: "Email · Grok sends from your Anura Outlook", text: "Text · Grok sends from your number", schedule: "Book a call · Grok puts it on the calendar", nudge: "Follow-up · Bella bumps everyone who hasn't replied" };
  var who = function (n) { return String(n || "").split(",")[0].trim().toLowerCase().replace(/\s+/g, " "); };
  /**
   * One card per person. Everything waiting on Rachel about someone (a LinkedIn reply, an email, a text) is a step on
   * their card, in the order she'd reach for it. A reply she already sent is not a step any more.
   */
  function people(d, drafts) {
    var out = [], by = {};
    var get = function (name) { var k = who(name) || "?" + out.length; if (!by[k]) out.push(by[k] = { key: k, name: name, steps: [], replied: false }); return by[k]; };
    d.replies.forEach(function (t) { var g = get(t.name); if ((drafts[t.id] || {}).sent) g.replied = true; else g.steps.push({ reply: t }); if (!g.head) g.head = t; });
    d.tasks.forEach(function (t) { if (t.kind !== "nudge") get(t.name).steps.push({ task: t }); });
    return out.filter(function (g) { return g.steps.length; });
  }
  function replyHead(t) {
    var d = S.drafts[t.id] || { loading: true };
    var box = d.inbox === "recruiter" ? "Recruiter" : d.inbox === "personal" ? "Personal LinkedIn" : "LinkedIn";
    var h = '<div class="td-meta"><b>' + box + '</b> · ' + e(d.job ? "#" + d.job.id + " " + d.job.title : "no job matched") +
      (d.profileUrl ? ' · <a href="' + e(d.profileUrl) + '" target="_blank" rel="noopener" style="color:#176087;font-weight:600">LinkedIn profile ↗</a>' : "") + '</div>';
    if (t.last_text) h += '<div class="td-quote">' + e(t.last_text.length > 320 ? t.last_text.slice(0, 320) + "…" : t.last_text) + '</div>';
    if (t.person && window.RV) h += RV.about(t.person);
    return h;
  }
  function replyStep(t) {
    var d = S.drafts[t.id] || { loading: true }, h = "";
    if (d.loading) return '<div class="td-meta">Bella is writing a reply…</div>';
    if (d.error) return '<div class="td-flag no">' + e(d.error) + '</div><div class="td-btns"><button onclick="TD.redo(' + t.id + ')">Try again</button></div>';
    if (d.dnu) return '<div class="td-flag no">' + e(d.fitWhy || "Marked DNU in Bullhorn. Don't pursue.") + '</div><div class="td-btns"><button onclick="TD.skip(' + t.id + ')">Done, no reply</button><button style="color:#8a1c1c;border-color:#f1c4c4" onclick="TD.notTarget(' + t.id + ')">Not a target</button></div>';
    if (d.fit === "no") h += '<div class="td-flag no">Not a target: ' + e(d.fitWhy || "") + '</div>';
    else if (d.flags && d.flags.length) h += '<div class="td-flag">' + e(d.flags.join(" · ")) + '</div>';
    h += '<textarea id="td-t-' + t.id + '" rows="4">' + e(d.draft || "") + '</textarea>';
    return h + '<div class="td-btns"><button class="go" id="td-s-' + t.id + '" onclick="TD.send(' + t.id + ')">Send</button><button onclick="TD.skip(' + t.id + ')">Done, no reply</button></div>' +
      '<div class="td-btns"><button onclick="TD.feedback(' + t.id + ')">Tell Bella</button><button style="color:#8a1c1c;border-color:#f1c4c4" onclick="TD.notTarget(' + t.id + ')">Not a target</button></div>';
  }
  function taskStep(t) {
    return (t.to ? '<div class="td-meta">To ' + e(t.to) + (t.subject ? " · " + e(t.subject) : "") + '</div>' : "") +
      '<textarea id="td-a-' + t.id + '" rows="' + (t.kind === "email" ? 7 : 3) + '">' + e(t.body || "") + '</textarea>' +
      '<div class="td-btns"><button class="go" onclick="TD.approve(' + t.id + ',this)">Approve</button><button onclick="TD.cancelTask(' + t.id + ')">Don\'t send</button></div>';
  }
  var stepName = function (s) { return s.reply ? "Reply on LinkedIn" : ({ email: "Email", text: "Text", schedule: "Book a call" }[s.task.kind] || s.task.kind) + (s.task.to ? " to " + s.task.to : ""); };
  function personCard(g, gi) {
    var at = Math.min(S.pick[g.key] || 0, g.steps.length - 1), now = g.steps[at];
    var h = '<div class="td-card"><div class="td-k">' + e(now.reply ? "Reply" : KIND[now.task.kind] || now.task.kind) + '</div><div class="td-name">' + e(first(g.name)) + '</div>';
    if (g.head) h += replyHead(g.head);
    if (g.replied) h += '<div class="td-sent" style="margin:8px 0 0">You already replied on LinkedIn ✓</div>';
    if (g.steps.length > 1 || g.replied) h += '<div class="td-meta" style="margin-top:8px">' + (g.replied ? "Still drafted for " + e(first(g.name)) + ". Send only if you want to reach them another way." : "Bella drafted " + g.steps.length + " ways to answer. Send one.") + '</div>';
    h += now.reply ? replyStep(now.reply) : taskStep(now.task);
    g.steps.forEach(function (s, i) {
      if (i === at) return;
      h += '<div class="td-alt"><span>Also drafted: ' + e(stepName(s)) + '</span><button onclick="TD.pick(' + gi + "," + i + ')">Open</button>' + (s.task ? '<button onclick="TD.cancelTask(' + s.task.id + ')">Don\'t send</button>' : "") + '</div>';
    });
    return h + '</div>';
  }

  /** The firms with the best consultants: how many of their people Bella knows, who is new, and the list one tap away. */
  function firmWatch(d) {
    if (!d.firms || !d.firms.length) return "";
    var h = '<div class="td-card"><div class="td-k">Consultants at the best firms · Bella checks each firm once a day</div>' +
      '<div class="td-meta" style="margin-bottom:6px">Open to work is a hint for a consultant, not a promise: many leave it on. Nobody is left off for not showing it.</div>';
    d.firms.forEach(function (f) {
      var line = f.total ? f.total + (f.total === 1 ? " person" : " people") + (f.open ? ' · <b style="color:#0b6b3a">' + f.open + " open to work</b>" : "") + (f.soon ? ' · <b style="color:#92400e">' + f.soon + " near 6 months in</b>" : "") + (f.fresh ? ' · <b style="color:#15803d">' + f.fresh + " new this week</b>" : "") : f.problem ? "Couldn't look yet: " + e(f.problem.slice(0, 80)) : "Not looked at yet";
      var open = S.firm === f.key;
      h += '<div style="padding:11px 0;border-top:1px solid #eef1f5"><div style="display:flex;align-items:center;gap:10px"><div style="flex:1"><div class="td-name" style="font-size:15px">' + e(f.name) + '</div><div class="td-meta">' + line + '</div></div>' +
        (f.total ? '<button class="td-mini" onclick="TD.firm(\'' + e(f.key) + '\')">' + (open ? "Hide" : "See them") + "</button>" : "") + "</div>";
      if (open) h += firmPeople(S.firmPeople);
      h += "</div>";
    });
    return h + "</div>";
  }
  function firmPeople(list) {
    if (!list) return '<div class="td-meta" style="padding-top:8px">Loading…</div>';
    return list.slice(0, 60).map(function (p) {
      var tags = [];
      if (p.open_to_work && !p.dnu) tags.push('<b style="color:#0b6b3a">Open to work</b>');
      if (p.roll && !p.dnu) tags.push((p.roll.soon ? '<b style="color:#92400e">' : "<span>") + (p.roll.months < 1 ? "Just started this role" : p.roll.months + (p.roll.months === 1 ? " month" : " months") + " in this role") + " · six months is " + e(new Date(p.roll.freeAround + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" })) + (p.roll.soon ? "</b>" : "</span>"));
      if (p.fresh) tags.push('<b style="color:#15803d">New</b>');
      if (p.dnu) tags.push('<b style="color:#8a1c1c">DNU: do not contact</b>');
      else if (p.candidate_id) tags.push("In Bullhorn" + (p.bh_status ? " · " + e(p.bh_status) : ""));
      else if (p.name) tags.push("Not in Bullhorn");
      if (p.messaged) tags.push("Messaged for " + e(p.messaged));
      if (p.degree === 1) tags.push("1st connection");
      var name = p.name || "Name hidden by LinkedIn";
      return '<div style="padding:9px 0 0"><div class="td-name" style="font-size:14px">' + (/^https:\/\/www\.linkedin\.com\//.test(p.url || "") ? '<a href="' + e(p.url) + '" target="_blank" rel="noopener" style="color:#176087">' + e(name) + " ↗</a>" : e(name)) + '</div>' +
        '<div class="td-meta">' + e(p.title || p.headline || "") + (p.location ? " · " + e(p.location) : "") + '</div><div class="td-meta">' + tags.join(" · ") + "</div></div>";
    }).join("") + (list.length > 60 ? '<div class="td-meta" style="padding-top:8px">Showing 60 of ' + list.length + ".</div>" : "");
  }

  function paint() {
    var m = document.getElementById("main"); if (!m || window.tab !== "home") return;
    var d = S.data;
    if (!d) { m.innerHTML = '<div class="td-done">Loading…</div>'; return; }
    var folk = S.groups = people(d, S.drafts), nudges = d.tasks.filter(function (t) { return t.kind === "nudge"; });
    var n = folk.length + nudges.length + d.calls.length + d.lists.length + d.asks.length + d.ready.length + d.same.length + d.news.length + d.joined.length;
    var h = '<div class="td-head">' + (n ? n + (n === 1 ? " thing needs you" : " things need you") : "You're clear") + '</div>';
    h += '<div class="td-sub">' + (d.working.length ? "Bella is working on " + d.working.length + (d.working.length === 1 ? " task" : " tasks") + "." : "Tell Bella what to work on below.") + '</div>';
    if (d.busy.length) {
      h += '<div class="td-card"><div class="td-k">Bella is working on</div>';
      d.busy.forEach(function (b) {
        var p = b.progress, line;
        if (b.status === "running" && p) line = p.step + (p.total ? " · " + p.done + " of " + p.total : "") + "…";
        else if (b.status === "running") line = "Starting…";
        else line = b.place === 0 ? "Next up" : "In line (" + (b.place + 1) + ")";
        var pct = p && p.total ? Math.round(100 * p.done / p.total) : (b.status === "running" ? 8 : 0);
        h += '<div style="padding:10px 0;border-top:1px solid #eef1f5"><div class="td-name" style="font-size:15px">#' + b.jobId + " " + e(b.title || "") + '</div><div class="td-meta">' + e(b.client || "") + " · " + e(line) + '</div>' +
          (b.status === "running" ? '<div style="height:6px;background:#eef1f5;border-radius:3px;margin-top:6px"><div style="height:6px;width:' + Math.max(pct, 6) + '%;background:#0b6b3a;border-radius:3px"></div></div>' : "") + '</div>';
      });
      h += '<div class="td-meta" style="margin-top:6px">Takes about 10 minutes per job. The list shows up here when she\'s done.</div></div>';
      if (!S.poll) S.poll = setInterval(function () { if (window.tab !== "home") return; load().then(paint); }, 15000);
    }
    d.calls.forEach(function (c) {
      h += '<div class="td-card hot"><div class="td-k">Urgent call · first tap takes it</div><div class="td-name">' + e(c.name) + '</div><div class="td-meta">#' + e(c.job_id) + (c.why ? " · " + e(c.why) : "") + '</div>' +
        '<div class="td-btns"><a class="call" href="/reply-bot/claim/' + c.id + '">I\'ll call</a></div></div>';
    });
    d.ready.forEach(function (p) {
      h += '<div class="td-row send"><div><div class="td-name">' + p.ready + (p.ready === 1 ? " message" : " messages") + ' ready to send</div><div class="td-meta">' + e(p.title || "") + '</div></div><button onclick="TD.readSend(' + p.job_id + ')">Read and send</button></div>';
    });
    folk.forEach(function (g, gi) { h += personCard(g, gi); });
    nudges.forEach(function (t) {
      h += '<div class="td-card"><div class="td-k">' + e(KIND.nudge) + '</div><div class="td-name">' + e(t.name || "") + '</div>' +
        '<textarea id="td-a-' + t.id + '" rows="3">' + e(t.body || "") + '</textarea>' +
        '<div class="td-btns"><button class="go" onclick="TD.approve(' + t.id + ',this)">Send follow-ups</button><button onclick="TD.cancelTask(' + t.id + ')">Don\'t send</button></div></div>';
    });
    d.notes.forEach(function (x) {
      h += '<div class="td-card"><div class="td-k">Screen notes · from CoRecruit</div><div class="td-name">' + e(x.name || x.email || "") + '</div><div class="td-quote" style="white-space:pre-wrap">' + e(String(x.text || "").slice(0, 700)) + '</div>' + (x.url ? '<div class="td-meta"><a href="' + e(x.url) + '" target="_blank" rel="noopener">Open the call ↗</a></div>' : "") + '</div>';
    });
    if (d.joined.length) {
      h += '<div class="td-sec">New from the network page</div>';
      d.joined.forEach(function (x) {
        var free = x.free_kind === "now" ? "Free now" : x.free_kind === "date" && x.free_date ? "Free " + new Date(String(x.free_date).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }) : "Keeping options open";
        var li = /^https:\/\/www\.linkedin\.com\/in\//.test(x.linkedin || "") ? ' · <a href="' + e(x.linkedin) + '" target="_blank" rel="noopener" style="color:#176087;font-weight:600">LinkedIn ↗</a>' : "";
        h += '<div class="td-card"><div class="td-k">Joined the network' + (x.came_from ? " · from " + e(x.came_from) : "") + '</div><div class="td-name">' + e(x.first_name + " " + x.last_name) + '</div>' +
          '<div class="td-meta">' + e([x.role, x.certified ? "Certified: " + x.certified : "", free].filter(Boolean).join(" · ")) + '</div>' +
          '<div class="td-meta"><b>' + e((x.apps || []).concat(x.other ? [x.other] : []).join(", ")) + '</b></div>' +
          '<div class="td-meta">' + e([x.email, x.phone].filter(Boolean).join(" · ")) + li + (x.resume_name ? ' · <a href="/api/network-signups/' + Number(x.id) + '/file" style="color:#176087;font-weight:600">Resume</a>' : "") + '</div>' +
          (x.warn ? '<div class="td-flag no">' + e(x.warn) + '</div>' : "") + (x.why ? '<div class="td-flag">' + e(x.why) + '</div>' : "") +
          (x.state === "held" ? "" : '<div class="td-btns"><button class="go" onclick="TD.joinAdd(' + Number(x.id) + ',this)">Add to Bullhorn</button><button onclick="TD.joinJunk(' + Number(x.id) + ')">Not real</button></div>') + '</div>';
      });
    }
    if (d.resumes.length) {
      h += '<div class="td-sec">Resumes that came in</div>';
      d.resumes.forEach(function (x) {
        var st = x.state === "saved" ? ["Saved in Bullhorn", x.sent_to ? "sent to " + x.sent_to.split("@")[0].replace(/^./, function (c) { return c.toUpperCase(); }) : "", x.why].filter(Boolean).join(" · ") : x.state === "new" ? "Reading it now" : x.why || "Couldn't save it";
        h += '<div class="td-row"><div><div class="td-name">' + e(x.person || x.name) + '</div><div class="td-meta">' + e([x.title, x.company].filter(Boolean).join(", ")) + (x.job_id ? " · #" + x.job_id + " " + e(x.job_title || "") : "") + '</div><div class="td-meta"' + (/held|failed|asked/.test(x.state) ? ' style="color:#92400e;font-weight:600"' : "") + '>' + e(st) + '</div></div><a href="/api/resumes/' + x.id + '/file" style="flex-shrink:0;color:#176087;font-weight:600;padding:12px 4px">Open</a></div>';
      });
    }
    if (d.free.length) {
      h += '<div class="td-sec">Coming free · they told us when</div>';
      d.free.forEach(function (x) {
        var days = Math.round((Date.parse(x.date + "T12:00:00Z") - Date.now()) / 864e5), when = days <= 0 ? "Free now" : days <= 45 ? "Free in " + days + " day" + (days === 1 ? "" : "s") : "Free " + x.label;
        h += '<div class="td-row"><div><div class="td-name">' + e(x.name) + '</div><div class="td-meta">' + e([x.title, x.company].filter(Boolean).join(", ")) + '</div><div class="td-meta"><b style="color:' + (days <= 45 ? "#15803d" : "#64748b") + '">' + e(when) + '</b>' + (days > 0 && days <= 45 ? " · " + e(x.label) : "") + (x.said ? ' · &ldquo;' + e(x.said) + '&rdquo;' : "") + '</div></div><a href="https://cls91.bullhornstaffing.com/BullhornSTAFFING/OpenWindow.cfm?entity=Candidate&id=' + Number(x.candidateId) + '" target="_blank" rel="noopener" style="flex-shrink:0;color:#176087;font-weight:600;padding:12px 4px">Bullhorn</a></div>';
      });
    }
    h += firmWatch(d);
    if (d.lists.length) h += '<div class="td-sec">People to review</div>';
    d.lists.forEach(function (j) {
      h += '<div class="td-row"><div><div class="td-name">' + e(j.title) + '</div><div class="td-meta">' + e(j.client || "") + '</div></div><button onclick="openReview(' + j.jobId + ')">Review ' + j.pending + '</button></div>';
    });
    d.news.slice(0, 5).forEach(function (x) {
      h += '<div class="td-card"><div class="td-k">' + ({ rejection: "Client said no", requirement: "Client needs" }[x.kind] || "Job update") + ' · Grok heard this</div><div class="td-name">#' + x.job_id + ' ' + e(x.title || "") + '</div><div class="td-meta">' + e([x.client_name, x.who, x.heard_in].filter(Boolean).join(" · ")) + '</div>' +
        '<textarea id="td-n-' + x.id + '" rows="3" aria-label="What Bella should know">' + e(x.text) + '</textarea>' +
        '<div class="td-btns"><button class="go" onclick="TD.useNews(' + x.id + ',this)">Tell Bella</button><button onclick="TD.dropNews(' + x.id + ')">Ignore</button></div></div>';
    });
    d.same.slice(0, 5).forEach(function (q) {
      h += '<div class="td-card"><div class="td-k">Same person? · for the Bullhorn record</div><div class="td-name">' + e(q.name) + '</div><div class="td-meta">' + e([q.title, q.company].filter(Boolean).join(", ")) + (/^https:\/\/www\.linkedin\.com\//.test(q.url) ? ' · <a href="' + e(q.url) + '" target="_blank" rel="noopener" style="color:#176087;font-weight:600">LinkedIn ↗</a>' : "") + '</div>' +
        '<div class="td-quote">Bullhorn has someone with this name.</div>' +
        q.choices.map(function (c) { return '<div class="td-btns"><button class="go" data-k="' + e(q.key) + '" onclick="TD.same(this,' + Number(c.id) + ')">Yes: ' + e([c.title, c.company].filter(Boolean).join(", ") || "record #" + c.id) + '</button></div>'; }).join("") +
        '<div class="td-btns"><button data-k="' + e(q.key) + '" onclick="TD.same(this,0)">No, someone new</button></div></div>';
    });
    d.asks.forEach(function (a) {
      h += '<div class="td-card"><div class="td-k">Bella has a question</div><div class="td-quote">' + e((a.note || "").replace(/^Needs you:\s*/, "")) + '</div>' +
        '<div class="td-meta">' + e((a.mustHaves || "").slice(0, 120)) + '</div></div>';
    });
    // Open jobs Bella hasn't started: one card, urgent first, not a wall of cards.
    if (d.jobs.length) {
      var show = S.allJobs ? d.jobs : d.jobs.slice(0, 3);
      h += '<div class="td-card"><div class="td-k">' + d.jobs.length + ' open ' + (d.jobs.length === 1 ? 'job' : 'jobs') + ' Bella hasn\'t started</div>';
      show.forEach(function (j) {
        h += '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #eef1f5"><div style="flex:1"><div class="td-name" style="font-size:15px">' + e(j.title) + '</div><div class="td-meta">#' + j.id + " · " + e(j.client_name || "") + (j.type === 1 || j.type === 2 ? " · urgent" : "") + '</div></div>' +
          '<button style="font:600 15px -apple-system,system-ui,sans-serif;padding:10px 14px;border-radius:10px;border:0;background:#0b6b3a;color:#fff" onclick="TD.start(' + j.id + ',this)">Start</button></div>';
      });
      if (d.jobs.length > 3) h += '<div class="td-btns"><button onclick="TD.toggleJobs()">' + (S.allJobs ? "Show fewer" : "Show all " + d.jobs.length) + '</button></div>';
      h += '</div>';
    }
    if (d.pipes.length) {
      h += '<div class="td-card"><div class="td-k">All of Bella\'s jobs</div>';
      d.pipes.forEach(function (p) {
        var bits = [];
        if (p.to_review) bits.push("<b>" + p.to_review + "</b> to review");
        if (p.approved) bits.push(p.approved + " approved");
        if (p.messaged) bits.push(p.messaged + " messaged");
        if (p.replied) bits.push(p.replied + " replied");
        h += '<div onclick="openReview(' + p.job_id + ')" style="display:flex;align-items:center;gap:10px;padding:11px 0;border-top:1px solid #eef1f5;cursor:pointer"><div style="flex:1"><div class="td-name" style="font-size:15px">#' + p.job_id + " " + e(p.title || "") + '</div><div class="td-meta">' + e(p.client_name || "") + " · " + (bits.join(" · ") || p.total + " people") + '</div></div><div style="color:#9aa7b4;font-size:22px">›</div></div>';
      });
      h += '</div>';
    }
    if (!n && !d.jobs.length) h += '<div class="td-done">Nothing waiting on you. Bella will ping you when someone replies.</div>';
    h += '<div class="td-ask"><input id="td-ask" placeholder="Tell Bella… e.g. find HB analysts for #458" onkeydown="if(event.key===\'Enter\')TD.ask()"><button onclick="TD.ask()">Send</button></div>';
    // What she has typed stays typed through a repaint: replies and Grok's drafts alike.
    var keep = {}; Array.prototype.forEach.call(m.querySelectorAll("textarea[id^=td-t-],textarea[id^=td-a-]"), function (el) { keep[el.id] = el.value; });
    m.innerHTML = '<div class="td-wrap">' + h + "</div>";
    Object.keys(keep).forEach(function (id) { var el = document.getElementById(id); if (el) el.value = keep[id]; });
  }

  window.TD = {
    render: async function () { css(); if (!S.data) paint(); await load(); paint(); },
    redo: function (id) { draft(id, true); paint(); },
    pick: function (gi, i) { var g = (S.groups || [])[gi]; if (g) { S.pick[g.key] = i; paint(); } },
    people: people,
    firmPeople: firmPeople,
    firm: function (key) {
      if (S.firm === key) { S.firm = null; S.firmPeople = null; return paint(); }
      S.firm = key; S.firmPeople = null; paint();
      apiFetch("firm-watch/" + key).then(function (r) { if (S.firm === key) { S.firmPeople = r.people || []; paint(); } }).catch(function (err) { if (S.firm === key) { S.firm = null; paint(); } if (window.showToast) showToast(err.message, "error"); });
    },
    send: function (id) {
      var d = S.drafts[id], ta = document.getElementById("td-t-" + id), b = document.getElementById("td-s-" + id);
      if (!d || !ta || !ta.value.trim()) return;
      var t = S.data.replies.find(function (x) { return x.id === id; }) || {};
      b.disabled = true; b.textContent = "Sending…";
      apiFetch("reply-bot/send", { method: "POST", body: { chatId: d.chatId, text: ta.value.trim(), threadPk: id, name: t.name } })
        .then(function () { d.sent = true; paint(); if (window.showToast) showToast("Sent to " + first(t.name)); })
        .catch(function (err) { b.disabled = false; b.textContent = "Send"; if (window.showToast) showToast("Not sent: " + err.message, "error"); });
    },
    approve: function (id, btn) {
      var ta = document.getElementById("td-a-" + id); btn.disabled = true; btn.textContent = "Sending…";
      apiFetch("agent/tasks/" + id + "/approve", { method: "POST", body: { body: ta ? ta.value : undefined } }).then(function () {
        S.data.tasks = S.data.tasks.filter(function (t) { return t.id !== id; }); paint(); if (window.showToast) showToast("Approved. On its way");
      }).catch(function (err) { btn.disabled = false; btn.textContent = "Approve"; if (window.showToast) showToast(err.message, "error"); });
    },
    cancelTask: function (id) {
      apiFetch("agent/tasks/" + id + "/cancel", { method: "POST", body: {} }).then(function () { S.data.tasks = S.data.tasks.filter(function (t) { return t.id !== id; }); paint(); });
    },
    notTarget: function (id) {
      var d = S.drafts[id] || {}; var t = S.data.replies.find(function (x) { return x.id === id; }) || {};
      var why = window.prompt("Why isn't " + first(t.name) + " a target? (Bella learns from this)", "");
      if (why === null) return;
      apiFetch("reply-bot/not-target", { method: "POST", body: { threadPk: id, chatId: d.chatId, name: t.name, reason: why } }).then(function () {
        S.data.replies = S.data.replies.filter(function (x) { return x.id !== id; }); paint(); if (window.showToast) showToast(first(t.name) + " won't be pursued");
      }).catch(function (err) { if (window.showToast) showToast(err.message, "error"); });
    },
    feedback: function (id) {
      var d = S.drafts[id] || {}; var t = S.data.replies.find(function (x) { return x.id === id; }) || {};
      var txt = window.prompt("What should Bella do differently? e.g. \"Ask if she's Epic certified and in which apps\"", "");
      if (!txt || !txt.trim()) return;
      apiFetch("reply-bot/feedback", { method: "POST", body: { chatId: d.chatId, name: t.name, text: txt.trim(), draft: d.draft } }).then(function () {
        if (window.showToast) showToast("Got it. Rewriting with your note");
        window.TD.redo(id);
      }).catch(function (err) { if (window.showToast) showToast(err.message, "error"); });
    },
    // Same as typing it under "Not right?": she takes off the misfits, searches again and remembers it for the job.
    useNews: function (id, b) {
      var x = S.data.news.find(function (n) { return n.id === id; }), t = document.getElementById("td-n-" + id), v = t ? t.value.trim() : "";
      if (!x || !v) return;
      b.disabled = true; b.textContent = "Telling Bella…";
      apiFetch("sourcing/" + x.job_id + "/feedback", { method: "POST", body: { text: v } }).then(function () { return apiFetch("agent/job-news/" + id + "/used", { method: "POST", body: {} }); })
        .then(function () { S.data.news = S.data.news.filter(function (n) { return n.id !== id; }); if (window.showToast) showToast("Bella's fixing the list and searching again"); paint(); })
        .catch(function (err) { b.disabled = false; b.textContent = "Tell Bella"; if (window.showToast) showToast(err.message, "error"); });
    },
    dropNews: function (id) { apiFetch("agent/job-news/" + id + "/ignored", { method: "POST", body: {} }).then(function () { S.data.news = S.data.news.filter(function (n) { return n.id !== id; }); paint(); }); },
    joinAdd: function (id, btn) {
      btn.disabled = true; btn.textContent = "Adding…";
      apiFetch("network-signups/" + id + "/add", { method: "POST", body: {} }).then(function (r) {
        if (window.showToast) showToast(r.asked ? "Same name in Bullhorn: answer the question below, then tap Add again" : r.held ? "They're a client contact in Bullhorn" : "Added to Bullhorn");
        return load().then(paint);
      }).catch(function (err) { btn.disabled = false; btn.textContent = "Add to Bullhorn"; if (window.showToast) showToast(err.message, "error"); });
    },
    joinJunk: function (id) { apiFetch("network-signups/" + id + "/junk", { method: "POST", body: {} }).then(function () { S.data.joined = S.data.joined.filter(function (x) { return x.id !== id; }); paint(); }).catch(function (err) { if (window.showToast) showToast(err.message, "error"); }); },
    same: function (b, id) {
      var k = b.getAttribute("data-k"); b.disabled = true;
      apiFetch("bullhorn-log/answer", { method: "POST", body: { key: k, id: id } }).then(function () { S.data.same = S.data.same.filter(function (q) { return q.key !== k; }); paint(); })
        .catch(function (err) { b.disabled = false; if (window.showToast) showToast(err.message, "error"); });
    },
    skip: function (id) {
      apiFetch("reply-desk/" + id + "/close", { method: "POST", body: { closed: true } }).then(function () {
        S.data.replies = S.data.replies.filter(function (t) { return t.id !== id; }); paint();
      });
    },
    // Opens the exact messages, with who they go to. Nothing sends from here unseen.
    readSend: function (jobId) { if (window.RV) RV.openSend = true; openReview(jobId); },
    toggleJobs: function () { S.allJobs = !S.allJobs; paint(); },
    start: function (id, btn) {
      btn.disabled = true; btn.textContent = "Starting…";
      apiFetch("sourcing/" + id + "/find", { method: "POST", body: {} }).then(function () {
        S.data.jobs = S.data.jobs.filter(function (j) { return j.id !== id; }); if (window.showToast) showToast("Bella's on it"); load().then(paint);
      }).catch(function (err) { btn.disabled = false; btn.textContent = "Start"; if (window.showToast) showToast(err.message, "error"); });
    },
    ask: function () {
      var el = document.getElementById("td-ask"); var v = (el && el.value || "").trim(); if (!v) return;
      apiFetch("bella-tasks", { method: "POST", body: { text: v } }).then(function () { el.value = ""; if (window.showToast) showToast("Bella's on it"); load().then(paint); })
        .catch(function (err) { if (window.showToast) showToast("Didn't send: " + err.message, "error"); });
    },
  };
  // New replies show up without a refresh, but never while she's typing.
  setInterval(function () { if (window.tab === "home" && !document.hidden && S.data && !(window.FRESH && window.FRESH.typing())) load().then(paint).catch(function () {}); }, 60000);
  if (window.tab === "home") window.TD.render(); // boot ran before this file loaded
})();
