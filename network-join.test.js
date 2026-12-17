"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const j = require("./network-join");

const NOW = Date.parse("2026-12-17T16:00:00Z");
const good = (o) => Object.assign({ firstName: "Jordan", lastName: "Rivera", email: "Jordan@Email.com", phone: "(608) 555-0100", apps: ["Resolute HB", "Cadence"], certified: "Yes", role: "Analyst", free: "date", freeDate: "2027-03-01", linkedin: "linkedin.com/in/jordan-rivera", started: NOW - 60000 }, o);
const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200, 1)]).toString("base64");

test("K102 a real sign-up comes through clean, in fixed answers", () => {
  const p = j.parse(good({ resume: { name: "x.pdf", data: pdf } }), NOW);
  assert.deepEqual(p.row, { first: "Jordan", last: "Rivera", email: "jordan@email.com", phone: "608-555-0100", linkedin: "https://www.linkedin.com/in/jordan-rivera", apps: ["Resolute HB", "Cadence"], other: "", certified: "Yes", role: "Analyst", free: "date", freeDate: "2027-03-01" });
  assert.equal(p.file.name, "Jordan Rivera Resume.pdf", "the file is named by us, never by what they called it");
  assert.equal(j.parse(good({ free: "now" }), NOW).row.freeDate, "2026-12-17"); assert.equal(j.parse(good({ free: "open", freeDate: "2027-03-01" }), NOW).row.freeDate, "");
  assert.equal(j.parse(good({ phone: "", linkedin: "", apps: [], other: "Tapestry" }), NOW).row.other, "Tapestry");
  assert.equal(j.APPS.length, 28);
});

test("K102 robots are dropped quietly; bad answers are named; nothing they type can pick its own values", () => {
  assert.deepEqual(j.parse(good({ website: "http://x" }), NOW), { junk: true }, "the hidden box");
  assert.deepEqual(j.parse(good({ started: NOW - 500 }), NOW), { junk: true }, "faster than a person");
  assert.deepEqual(j.parse(good({ started: undefined }), NOW), { junk: true }); assert.deepEqual(j.parse(null, NOW), { junk: true });
  for (const [o, re] of [[{ firstName: "J" }, /first and last name/], [{ lastName: "<script>" }, /first and last name/], [{ email: "nope" }, /email/], [{ email: "a@b.co<x>" }, /email/], [{ phone: "12345" }, /cell/],
    [{ linkedin: "https://evil.example/in/x" }, /LinkedIn/], [{ linkedin: "javascript:alert(1)" }, /LinkedIn/], [{ apps: [], other: "" }, /at least one/], [{ free: "date", freeDate: "2020-01-01" }, /date/], [{ free: "date", freeDate: "soon" }, /date/]])
    assert.match(j.parse(good(o), NOW).error, re, JSON.stringify(o));
  const p = j.parse(good({ apps: ["Resolute HB", "Resolute HB", "<b>Made up</b>", 7], certified: "Absolutely", role: "CEO", free: "whenever", other: "  Tapestry\u0000\n<img src=x onerror=1>  " }), NOW).row;
  assert.deepEqual([p.apps, p.certified, p.role, p.free], [["Resolute HB"], "", "", "open"]); assert.equal(p.other, "Tapestry <img src=x onerror=1>", "kept as plain text; it is escaped wherever it is shown");
  assert.match(j.note({ apps: p.apps, other: p.other, certified: "", role: "", free: "open", email: "a@b.co" }), /Tapestry &lt;img src=x onerror=1&gt;/); assert.doesNotMatch(j.note({ apps: [], other: "<script>", free: "open" }), /<script>/);
});

test("K102 a resume is judged by its contents and size, not its name", () => {
  const b64 = (buf) => buf.toString("base64"), file = (data, name) => j.parse(good({ resume: { name: name || "resume.pdf", data: data } }), NOW);
  assert.equal(j.kindOf(Buffer.from("%PDF-1.4 aaaa")), "pdf"); assert.equal(j.kindOf(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0])), "docx"); assert.equal(j.kindOf(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0])), "doc");
  assert.match(file(b64(Buffer.from("MZ this is a program, renamed")), "resume.pdf").error, /PDF or Word/);
  assert.match(file(b64(Buffer.from("<html><script>alert(1)</script>")), "cv.docx").error, /PDF or Word/);
  assert.match(file(b64(Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(j.MAX_FILE + 10)]))).error, /over 5 MB/);
  assert.equal(file("data:application/pdf;base64," + pdf).file.buf.slice(0, 5).toString(), "%PDF-");
});

test("K102 no more than five an hour from one place, and a cap for the day", () => {
  let t = NOW; const allow = j.limiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(allow("1.1.1.1"), true);
  assert.equal(allow("1.1.1.1"), false); assert.equal(allow("2.2.2.2"), true);
  t += 61 * 60000; assert.equal(allow("1.1.1.1"), true, "an hour later");
  const cap = j.limiter(() => NOW); let ok = 0; for (let i = 0; i < 400; i++) if (cap("ip" + i)) ok++; assert.equal(ok, 300);
});

test("K102 only the page and its form are open without a login; the list, the resumes and the buttons are not", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "server.js"), "utf8"), exact = src.match(/const PUBLIC_EXACT = new Set\(\[(.*?)\]\)/)[1];
  assert.match(exact, /"\/join", "\/api\/join"/); assert.doesNotMatch(exact + src.match(/const PUBLIC_PREFIX = \[(.*?)\]/)[1], /network-signups/);
  const page = require("node:fs").readFileSync(require("node:path").join(__dirname, "public/join.html"), "utf8");
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/); assert.match(page, /https:\/\/www\.anuraconnect\.com\//); assert.doesNotMatch(page, /architect|never contact/i);
  j.APPS.forEach((a) => assert.ok(page.indexOf('"' + a + '"') > 0, a + " is on the page"));
  assert.doesNotMatch(page, /innerHTML/, "the page never writes anything as HTML");
});
