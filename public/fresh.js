/* Keeps an open dashboard on the newest version. Checks when you come back to it and every minute; reloads
   by itself unless you're in the middle of typing, then it waits. */
(function () {
  var first = null, due = false;
  function typing() {
    return Array.prototype.some.call(document.querySelectorAll("textarea,input:not([type=search]):not([type=checkbox]):not([type=radio])"), function (e) { return !e.disabled && e.offsetParent && e.value !== e.defaultValue; });
  }
  function apply() { if (due && !typing()) location.reload(); }
  function check() {
    if (due) return apply();
    if (document.hidden) return;
    fetch("/api/version").then(function (r) { return r.ok ? r.json() : null; }).then(function (v) { if (!v || !v.v) return; if (first === null) first = v.v; else if (v.v !== first) { due = true; apply(); } }).catch(function () {});
  }
  check(); setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
  window.FRESH = { typing: typing };
})();
