/* Keeps an open dashboard on the newest version. Checks when you come back to it and every minute; reloads
   by itself unless you're in the middle of typing, then it waits. */
(function () {
  var first = null, due = false;
  function typing() {
    return Array.prototype.some.call(document.querySelectorAll("textarea,input:not([type=search]):not([type=checkbox]):not([type=radio])"), function (e) { return !e.disabled && e.offsetParent && e.value !== e.defaultValue; });
  }
  // Something is half typed: don't lose it, but say the page is out of date and offer the refresh.
  function offer() {
    if (document.getElementById("fresh-bar")) return;
    var b = document.createElement("button"); b.id = "fresh-bar"; b.type = "button"; b.textContent = "This page is out of date. Tap to refresh";
    b.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;min-height:44px;padding:10px 16px;border:0;background:#0E2E47;color:#fff;font:600 15px system-ui,sans-serif;cursor:pointer";
    b.onclick = function () { location.reload(); };
    document.body.appendChild(b);
  }
  function apply() { if (!due) return; if (typing()) offer(); else location.reload(); }
  function check() {
    if (due) return apply();
    if (document.hidden) return;
    fetch("/api/version").then(function (r) { return r.ok ? r.json() : null; }).then(function (v) { if (!v || !v.v) return; if (first === null) first = v.v; else if (v.v !== first) { due = true; apply(); } }).catch(function () {});
  }
  check(); setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
  window.FRESH = { typing: typing };
})();
