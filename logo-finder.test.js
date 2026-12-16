"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const f = require("./logo-finder");

test("which website is the client's", function () {
  [["memorialhermann.org", "Memorial Hermann Health System"], ["templehealth.org", "Temple Health"], ["christianacare.org", "ChristianaCare"], ["mainehealth.org", "Maine Health"], ["ssmhealth.com", "SSM Health"]]
    .forEach(function (x) { assert.equal(f.domainIsClient(x[0], x[1]), true, x[0]); });
  [["temple.edu", "Temple Health"], ["memorial.org", "Memorial Health"], ["memorialcare.org", "Memorial Hermann Health System"], ["memorialhermann.org", "Memorial Health"], ["tegria.com", "Temple Health"]]
    .forEach(function (x) { assert.equal(f.domainIsClient(x[0], x[1]), false, x[0]); });
  assert.deepEqual(f.websitesFor("Temple Health", ["a@tuhs.temple.edu", "b@tuhs.temple.edu", "c@templehealth.org", "d@gmail.com", "\"Quinn, Patrick J\"", null]), ["templehealth.org", "tuhs.temple.edu"]);
});

test("which image is the logo", function () {
  const html = '<title>Welcome &amp; hello</title><meta property="og:site_name" content="Temple Health">' +
    '<script type="application/ld+json">{"@graph":[{"@type":"Organization","logo":{"url":"/ld.png"}}]}</script>' +
    '<header><img class="logo" alt="Magnet award" src="/magnet-logo.png"><a class="site-logo" href="/"><img alt="Temple Health" src="data:image/gif;base64,AA" data-src="/img/main.png?a=1&amp;b=2"></a></header>' +
    '<footer><a href="/"><img class="logo" src="/img/logo-white.png" alt="Temple Health"></a></footer>';
  const r = f.readPage(html, "https://www.templehealth.org/", "Temple Health");
  assert.equal(r.logos[0].url, "https://www.templehealth.org/img/main.png?a=1&b=2");
  assert.ok(r.logos.some(function (l) { return /ld\.png$/.test(l.url); }));
  assert.ok(!r.logos.some(function (l) { return /magnet/.test(l.url); }));
  assert.ok(f.pageIsClient(r.names, "Temple Health"));
  assert.ok(!f.pageIsClient(["Temple University"], "Temple Health"));
});

test("an inline svg logo is used only when it carries its own colors", function () {
  const page = function (svg) { return f.readPage('<header><a class="logo" href="/">' + svg + "</a></header>", "https://x.org/", "X").logos.length; };
  assert.equal(page('<svg viewBox="0 0 9 9"><path fill="#123456" d="M0 0h9v9z"/></svg>'), 1);
  assert.equal(page('<svg viewBox="0 0 9 9"><path class="a" d="M0 0h9v9z"/></svg>'), 0);
  assert.equal(page('<svg fill="none"><use href="#logo"/></svg>'), 0);
});

test("logos are trimmed, colored, and refused when they'd vanish on white or reach outside themselves", async function () {
  const svg = function (inner) { return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">' + inner + "</svg>"); };
  const ok = await f.render(svg('<rect x="100" y="60" width="200" height="80" fill="#1a6b8f"/>'));
  const m = await require("sharp")(ok.buffer).metadata();
  assert.equal(m.format, "png"); assert.ok(m.height <= 160 && Math.abs(m.width / m.height - 2.5) < 0.2, m.width + "x" + m.height);
  assert.equal(ok.accent, "#1a6b8f");
  assert.equal(await f.render(svg('<rect width="300" height="80" fill="#fff"/><rect x="310" width="50" height="80" fill="#c00"/>')), null, "white lettering");
  assert.equal(await f.render(svg('<image href="https://evil.example/x.png" width="10" height="10"/>')), null);
  assert.equal(await f.render(svg('<rect width="300" height="80" fill="url(https://evil.example/#a)"/>')), null);
  assert.ok(await f.render(svg('<defs><linearGradient id="g"><stop stop-color="#00f"/></linearGradient></defs><rect width="300" height="80" fill="url(#g)"/>')));
});
