"use strict";
/* Finds a client's logo on the client's own website.
   Which website: the email domains of that client's Bullhorn contacts (Bullhorn's website field is nearly always blank).
   Which image: what the page itself calls its logo, in the header first. Partner, award and white-on-dark logos are passed over.
   "sure" matters: a logo goes on a client-facing page without anyone looking, so it's only used on its own when the
   site is clearly that client's. Pure functions except render(), which needs sharp. */

const PERSONAL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|comcast|verizon|att|sbcglobal|bellsouth|charter|cox|earthlink|protonmail|proton|anuraconnect|carexconsultinggroup)\./i;
const GENERIC = /^(the|inc|llc|corp|corporation|health|healthcare|system|systems|hospital|hospitals|medical|center|centers|clinic|clinics|care|network|services|group|and|of)$/;

function words(s) { return String(s || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/&/g, " and ").replace(/['’.]/g, "").split(/[^a-z0-9]+/).filter(Boolean); }
function squash(s) { return words(s).join(""); }

/** "tuhs.temple.edu" → "temple" */
function core(host) {
  const p = String(host || "").toLowerCase().split(".").filter(Boolean);
  return p.length < 2 ? "" : p[p.length - 2].replace(/[^a-z0-9]/g, "");
}

/** Is this web address plainly this client's? "Memorial Hermann Health System" = memorialhermann.org.
    A .edu is the university, not the hospital, so it never counts by itself. */
function domainIsClient(host, clientName) {
  if (/\.edu$/i.test(host)) return false;
  const c = core(host), w = words(clientName);
  if (c.length < 5 || !w.length) return false;
  const all = w[0] === "the" ? w.slice(1) : w;
  for (let n = all.length; n > 0; n--) {
    const rest = all.slice(n);
    if (!rest.every(function (x) { return GENERIC.test(x); })) return false;
    if (all.slice(0, n).join("") !== c) continue;
    // One plain word ("memorial.org" for "Memorial Health") could be anybody.
    return n > 1 || rest.length === 0;
  }
  return false;
}

/** Does the page call itself this client? */
function pageIsClient(names, clientName) {
  const want = squash(clientName);
  return want.length >= 6 && (names || []).some(function (n) { return squash(n).indexOf(want) >= 0; });
}

/** Contact emails → the websites worth trying, best first. */
function websitesFor(clientName, emails) {
  const n = {};
  (emails || []).forEach(function (e) {
    const m = /^[^@\s"]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(String(e || "").trim());
    if (!m || PERSONAL.test(m[1])) return;
    const h = m[1].toLowerCase();
    n[h] = (n[h] || 0) + 1;
  });
  const name = squash(clientName);
  return Object.keys(n).sort(function (a, b) {
    const s = function (h) { return (core(h) === name ? 2 : 0) + (domainIsClient(h, clientName) ? 1 : 0); };
    return s(b) - s(a) || n[b] - n[a] || (a < b ? -1 : 1);
  }).slice(0, 3);
}

function decode(s) {
  return String(s || "").replace(/&#x([0-9a-f]{1,6});/gi, function (m, h) { const c = parseInt(h, 16); return c <= 0x10ffff ? String.fromCodePoint(c) : ""; })
    .replace(/&#(\d{1,7});/g, function (m, d) { return Number(d) <= 0x10ffff ? String.fromCodePoint(Number(d)) : ""; })
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}
function attrs(tag) {
  const out = {}, re = /([a-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
  let m;
  while ((m = re.exec(tag))) { const k = m[1].toLowerCase(); if (!(k in out)) out[k] = decode(m[2] != null ? m[2] : m[3] != null ? m[3] : m[4]); }
  return out;
}

const NOT_THEIRS = /magnet|award|accredit|ranking|us-?news|usnews|leapfrog|facebook|twitter|linkedin|instagram|youtube|tiktok|google|app-?store|partner|sponsor|affiliate|mychart|epic|foundation|joint-?commission|badge|flag/i;
const FOR_DARK = /white|reverse|knockout|inverse|inverted|negative|footer|-dark|on-dark|-rev\b/i;

/** Page → { names, logos: [{ url | svg, score }] } best first. */
function readPage(html, pageUrl, clientName) {
  const src = String(html || "").slice(0, 3000000).replace(/<!--[\s\S]{0,20000}?-->/g, "");
  const names = [];
  const title = /<title[^>]*>([^<]{1,300})/i.exec(src);
  if (title) names.push(decode(title[1]).trim());
  (src.match(/<meta\b[^>]{1,1000}>/gi) || []).forEach(function (t) {
    const a = attrs(t);
    if (/^(og:site_name|application-name)$/i.test(a.property || a.name || "") && a.content) names.push(a.content);
  });
  const want = squash(clientName), found = [];
  const add = function (raw, score) {
    let u;
    if (!raw || /^data:/i.test(raw)) return;
    try { u = new URL(raw, pageUrl); } catch (e) { return; }
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") return;
    if (NOT_THEIRS.test(u.pathname)) score -= 80;
    if (FOR_DARK.test(u.pathname)) score -= 25;
    found.push({ url: u.toString(), score: score });
  };

  // What the site tells search engines its logo is.
  const ld = /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ld.exec(src))) {
    let j; try { j = JSON.parse(m[1]); } catch (e) { continue; }
    let left = 400;
    (function walk(o) {
      if (!o || typeof o !== "object" || left-- <= 0) return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (o.logo && /organi[sz]ation|hospital|medical|business|clinic/i.test(String(o["@type"]))) {
        const l = Array.isArray(o.logo) ? o.logo[0] : o.logo;
        add(typeof l === "string" ? l : l && (l.url || l.contentUrl), 75);
      }
      Object.keys(o).forEach(function (k) { walk(o[k]); });
    })(j);
  }

  const headEnd = (function () { const i = src.search(/<\/header>/i); return i < 0 ? Math.min(src.length, 150000) : i; })();
  const around = function (i) { return src.slice(Math.max(0, i - 400), i); };
  const home = function (before) {
    const i = before.lastIndexOf("<a");
    if (i < 0 || before.indexOf("</a", i) >= 0) return false;
    const href = attrs(before.slice(i)).href;
    if (href == null) return false;
    try { const u = new URL(href, pageUrl); return u.hostname === new URL(pageUrl).hostname && /^\/(home\/?|index\.\w+|en\/?)?$/i.test(u.pathname); } catch (e) { return false; }
  };
  const score = function (i, tag, a) {
    const before = around(i), own = [a.src, a["data-src"], a.alt, a["class"], a.id, a.title, a["aria-label"]].join(" ");
    const open = before.slice(before.lastIndexOf("</") + 1);
    let s = 0;
    if (/logo/i.test(own)) s += 50; else if (/logo/i.test(open)) s += 35;
    if (want.length >= 5 && squash(a.alt || a["aria-label"] || a.title).indexOf(want) >= 0) s += 25;
    if (home(before)) s += 30;
    if (i < headEnd) s += 20;
    if (NOT_THEIRS.test(own)) s -= 80;
    if (FOR_DARK.test(own)) s -= 25;
    return s;
  };
  const img = /<img\b[^>]{1,6000}>/gi;
  while ((m = img.exec(src)) && found.length < 200) {
    const a = attrs(m[0]), set = a.srcset || a["data-srcset"] || "";
    const s = score(m.index, m[0], a);
    if (s < 60) continue;
    const big = set.split(/,\s+/).map(function (x) { const p = x.trim().split(/\s+/); return { u: p[0], n: parseFloat(p[1]) || 1 }; }).sort(function (x, y) { return y.n - x.n; })[0];
    const one = [a["data-src"], a["data-lazy-src"], a.src].filter(function (x) { return x && !/^data:/i.test(x); })[0];
    add(one || (big && big.u), s);
  }
  const svg = /<svg\b[^>]{0,4000}>/gi;
  while ((m = svg.exec(src)) && found.length < 200) {
    const s = score(m.index, m[0], attrs(m[0]));
    if (s < 60) continue;
    const end = src.indexOf("</svg>", m.index);
    if (end < 0 || end - m.index > 400000) continue;
    const body = src.slice(m.index, end + 6);
    // Colored by the site's stylesheet, or drawn elsewhere on the page: it would come out black or blank.
    if (!/fill\s*[:=]\s*["']?\s*(#|rgb|[a-z]{3,})/i.test(body.replace(/fill\s*[:=]\s*["']?\s*(none|currentcolor)/gi, "")) || /<use\b/i.test(body)) continue;
    found.push({ svg: body, score: s });
  }
  const seen = {};
  return {
    names: names,
    logos: found.filter(function (f) { return f.score >= 50; }).map(function (f, i) { f.i = i; return f; })
      .sort(function (a, b) { return b.score - a.score || a.i - b.i; })
      .filter(function (f) { const k = f.url || f.svg; if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, 5)
      .map(function (f) { return f.url ? { url: f.url, score: f.score } : { svg: f.svg, score: f.score }; }),
  };
}

function isSvg(buf) { return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>[]*>\s*)?<svg\b/i.test(Buffer.from(buf).subarray(0, 4000).toString("utf8").replace(/^﻿/, "")); }

/** Image → a trimmed PNG at most 160px tall plus its main color, or null when it wouldn't show on a white page. */
async function render(buf) {
  const sharp = require("sharp");
  let input = Buffer.from(buf);
  const opts = { limitInputPixels: 40000000 };
  if (isSvg(input)) {
    let s = input.toString("utf8");
    if (input.length > 2000000 || /<!ENTITY|<image\b|<foreignObject\b|<script\b|@import|(?:href|url)\s*(?:=\s*["']|\(\s*["']?)\s*(?!#|["'#])/i.test(s.replace(/xmlns(:\w+)?\s*=\s*["'][^"']*["']/g, ""))) return null;
    if (!/<svg\b[^>]*\bxmlns\s*=/i.test(s)) s = s.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    input = Buffer.from(s);
    const size = await sharp(input, opts).metadata();
    if (!size.height || !size.width) return null;
    opts.density = Math.max(1, Math.min(2400, Math.round(72 * 320 / Math.min(size.height, size.width * 2))));
  }
  const full = await sharp(input, opts).resize({ width: 1800, height: 640, fit: "inside", withoutEnlargement: true }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const d = full.data, W = full.info.width, H = full.info.height;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, ink = 0, solid = 0;
  const colors = {};
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    if (d[i + 3] <= 60) continue;
    solid++;
    if (r > 225 && g > 225 && b > 225) continue;
    ink++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (d[i + 3] < 200 || mx < 40 || mn > 215 || mx - mn < 40) continue;
    const k = (r >> 4) + "," + (g >> 4) + "," + (b >> 4), e = colors[k] || (colors[k] = { n: 0, r: 0, g: 0, b: 0 });
    e.n++; e.r += r; e.g += g; e.b += b;
  }
  if (x1 < 0) return null;
  const transparent = solid < W * H * 0.97;
  // White lettering with a colored mark: half the logo would vanish on our white header.
  if (transparent && ink / solid < 0.6) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (h < 24 || w < 40 || w / h > 14 || h / w > 2) return null;
  const pad = Math.round(h * 0.04), left = Math.max(0, x0 - pad), top = Math.max(0, y0 - pad);
  const png = await sharp(d, { raw: { width: W, height: H, channels: 4 } })
    .extract({ left: left, top: top, width: Math.min(W - left, w + pad * 2), height: Math.min(H - top, h + pad * 2) })
    .resize({ width: 900, height: 160, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  const best = Object.keys(colors).map(function (k) { return colors[k]; }).sort(function (a, b) { return b.n - a.n; })[0];
  return { buffer: png, type: "image/png", accent: best ? "#" + [best.r, best.g, best.b].map(function (v) { return ("0" + Math.round(v / best.n).toString(16)).slice(-2); }).join("") : "" };
}

/** One website → { logo, host, sure } or null. fetchPublic(url, kind) → { buffer, url }. */
async function fromWebsite(site, clientName, fetchPublic) {
  const page = await fetchPublic(site, "page");
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  const read = readPage(page.buffer.toString("utf8"), page.url, clientName);
  const sure = domainIsClient(host, clientName) || pageIsClient(read.names, clientName);
  for (const l of read.logos) {
    try {
      const img = await render(l.svg ? Buffer.from(l.svg) : (await fetchPublic(l.url, "image")).buffer);
      if (img) return { logo: img, host: host, sure: sure };
    } catch (e) { /* try the next one */ }
  }
  return null;
}

module.exports = { core, domainIsClient, pageIsClient, websitesFor, readPage, isSvg, render, fromWebsite };
