"use strict";
// One key for Rachel's Grok Bot to use the dashboard, made by the dashboard itself.
// Rachel never touches Railway: she opens /grok-key, taps Create, taps Copy, pastes it to Grok once.
// Only a hash is stored. The key opens a short list of endpoints, nothing else.

const crypto = require("crypto");

const ALLOWED = [
  ["GET", /^\/api\/reply-desk$/],
  ["GET", /^\/api\/reply-desk\/\d+$/],
  ["POST", /^\/api\/reply-bot\/draft$/],
  ["POST", /^\/api\/reply-bot\/send$/],
  ["POST", /^\/api\/reply-bot\/(not-target|feedback)$/],
  ["GET", /^\/api\/reply-bot\/(status|review|calls)$/],
  ["POST", /^\/api\/reply-desk\/ingest$/],
  ["GET", /^\/api\/sourcing-requests$/],
  ["POST", /^\/api\/bella-tasks$/],
  ["POST", /^\/api\/agent\/(claim|screen-note|resume|job-news)$/],
  ["GET", /^\/api\/agent\/jobs$/],
  ["POST", /^\/api\/agent\/tasks\/\d+\/done$/],
  ["GET", /^\/api\/agent\/(updates|notes)$/],
];
const hash = function (k) { return crypto.createHash("sha256").update(String(k)).digest("hex"); };

module.exports = function registerGrokKey(app, deps) {
  const db = deps.db;
  let cache = { at: 0, hashes: [] };
  async function ensure() { await db.query("CREATE TABLE IF NOT EXISTS agent_keys (id SERIAL PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ DEFAULT NOW(), revoked BOOLEAN DEFAULT false, last_used TIMESTAMPTZ)"); }
  async function hashes() {
    if (Date.now() - cache.at < 60000) return cache.hashes;
    try { await ensure(); cache = { at: Date.now(), hashes: (await db.getAll("SELECT key_hash FROM agent_keys WHERE NOT revoked")).map(function (r) { return r.key_hash; }) }; } catch (e) {}
    return cache.hashes;
  }

  /** Middleware check: true if this request carries a valid agent key for an allowed endpoint. */
  module.exports.isAgentRequest = async function (req) {
    const k = req.get("x-anura-key");
    if (!k || k.length < 30) return false;
    if (!ALLOWED.some(function (a) { return a[0] === req.method && a[1].test(req.path); })) return false;
    const h = hash(k);
    if ((await hashes()).indexOf(h) < 0) return false;
    db.query("UPDATE agent_keys SET last_used = NOW() WHERE key_hash = $1", [h]).catch(function () {});
    req.agent = "Grok";
    return true;
  };

  app.post("/api/grok-key", async function (req, res) {
    try {
      await ensure();
      await db.query("UPDATE agent_keys SET revoked = true WHERE name = 'grok'"); // one live key at a time
      const key = "ak_" + crypto.randomBytes(24).toString("base64url");
      await db.query("INSERT INTO agent_keys (name, key_hash) VALUES ('grok', $1)", [hash(key)]);
      cache.at = 0;
      res.json({ key: key }); // shown once, never stored in clear
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get("/grok-key", function (req, res) {
    const base = process.env.BASE_URL || "https://dashboard.anuraconnect.com";
    res.send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Grok key</title>' +
      '<body style="font:17px -apple-system,system-ui,sans-serif;padding:22px;max-width:520px">' +
      '<h2 style="margin:0 0 6px">Connect your Grok Bot</h2><p style="color:#555">Tap Create, then Copy, then paste it to Grok. Creating a new key turns off the old one.</p>' +
      '<button id="c" style="font-size:17px;padding:12px 18px;border-radius:10px;border:0;background:#0b3a5b;color:#fff">Create key</button>' +
      '<div id="o" style="display:none;margin-top:16px"><textarea id="t" rows="7" style="width:100%;font:14px ui-monospace,monospace;padding:10px;border-radius:8px" readonly></textarea>' +
      '<button id="cp" style="margin-top:8px;font-size:17px;padding:12px 18px;border-radius:10px;border:0;background:#0b6b3a;color:#fff">Copy message for Grok</button> <span id="ok" style="color:#0b6b3a"></span></div>' +
      '<script>document.getElementById("c").onclick=async function(){this.disabled=true;var r=await fetch("/api/grok-key",{method:"POST"});var j=await r.json();if(!j.key){alert(j.error||"failed");return;}' +
      'document.getElementById("t").value="Save this as a secret named ANURA_DASHBOARD_KEY and use it as the x-anura-key header for every call to ' + base + ': "+j.key;' +
      'document.getElementById("o").style.display="block";};' +
      'document.getElementById("cp").onclick=async function(){var t=document.getElementById("t");t.select();try{await navigator.clipboard.writeText(t.value);}catch(e){document.execCommand("copy");}document.getElementById("ok").textContent="Copied. Paste it to Grok.";};</script>');
  });
};
