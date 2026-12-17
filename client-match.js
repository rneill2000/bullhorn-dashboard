// "We can't poach anyone from our current clients."
// Match a person's current employers against Anura's current clients
// (Active Accounts + anyone with a consultant on contract now).
//
//   match  -> the employer is a current client: hard skip
//   maybe  -> names overlap but aren't clearly the same org (e.g. a parent
//             system vs one hospital): Rachel decides, approve stays locked
//             until she confirms

var GENERIC = /\b(the|of|and|inc|llc|corp|corporation|co|company|health|healthcare|health system|health systems|system|systems|medical|center|centre|centers|hospital|hospitals|regional|university|clinic|clinics|network|group|services|foundation)\b/g;

function norm(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9' ]+/g, " ").replace(/'s\b/g, "s").replace(/\s+/g, " ").trim();
}
function core(s) {
  return norm(s).replace(GENERIC, " ").replace(/\s+/g, " ").trim();
}
function words(s) { return core(s).split(" ").filter(function (w) { return w.length > 1; }); }

// "Exact Sciences MSA 2025", "MSA - MaineHealth", "CHRISTUS Health MSA 2024 (WTC)" -> the client's own name.
function fromAgreement(title) {
  if (!/\bMSA\b/i.test(title || "")) return "";
  var n = String(title).replace(/\([^)]*\)/g, " ").replace(/\bMSA\b/gi, " ").replace(/\b(19|20)\d{2}\b/g, " ").replace(/\s+/g, " ").replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, "");
  return core(n).length >= 4 ? n : "";
}

// Returns {client, strength: "match"|"maybe"} or null.
function matchClient(employer, clients) {
  if (!employer) return null;
  var eCore = core(employer), eWords = words(employer), eTight = eCore.replace(/\s/g, "");
  if (!eCore) return null;
  var best = null;
  (clients || []).forEach(function (c) {
    var name = c.name || c;
    var cCore = core(name), cWords = words(name), cTight = cCore.replace(/\s/g, "");
    if (!cCore) return;
    var strength = null, score = 0;
    if (eCore === cCore || eTight === cTight) { strength = "match"; score = 100; }
    else if ((" " + eCore + " ").indexOf(" " + cCore + " ") >= 0 || (cTight.length >= 8 && eTight.indexOf(cTight) >= 0)) {
      // Client name inside the employer's: a match when it leads ("UnityPoint Health - Des Moines")
      // or is several words long; otherwise only related ("Beth Israel Deaconess" vs "Deaconess").
      strength = cWords.length >= 2 || eTight.indexOf(cTight) === 0 ? "match" : "maybe";
      score = strength === "match" ? 50 + cWords.length : 25;
    } else if ((" " + cCore + " ").indexOf(" " + eCore + " ") >= 0) { strength = "maybe"; score = 30 + eWords.length; }
    else {
      var shared = cWords.filter(function (w) { return eWords.indexOf(w) >= 0; });
      if (shared.length >= 2) { strength = "maybe"; score = 35 + shared.length; }
    }
    if (!strength) return;
    var rank = (strength === "match" ? 1000 : 0) + score;
    if (!best || rank > best.rank) best = { client: c.of || name, clientId: c.id || null, strength: strength, rank: rank };
  });
  if (best) delete best.rank;
  return best;
}

// positions: [{title, company, employmentType}]
// A consultant on contract at a client is fine to recruit (Rachel, Dec 17, 2026); the client's own employee is not.
// how: "contract" = LinkedIn says that job is contract, freelance or self-employed. Fine to recruit.
//      "unclear"  = the title says consultant, or Bella read them as a consultant (kind), but the job isn't marked contract.
//                   Many hospitals call staff "consultant" ("Nurse Consultant"), so Rachel confirms before anyone is messaged.
//      "employee" = everything else, and anything LinkedIn marks full-time, part-time or permanent.
function clientConflict(positions, clients, kind) {
  var ps = (Array.isArray(positions) ? positions : [positions]).filter(function (p) { return p && p.company; });
  var hit = null;
  ps.forEach(function (p) {
    var m = matchClient(p.company, clients);
    if (!m) return;
    var type = String(p.employmentType || "");
    var how = /\b(contract|freelance|self[- ]employed)\b/i.test(type) ? "contract"
      : /\b(full[- ]?time|part[- ]?time|permanent)\b/i.test(type) ? "employee"
      : (/\bconsultant\b/i.test(p.title || "") && !/\bfte\b/i.test(p.title || "")) || /^(consultant_w2|independent_1099)$/.test(kind || "") ? "unclear" : "employee";
    var r = { client: m.client, clientId: m.clientId, strength: m.strength, employer: p.company, how: how };
    var rank = function (x) { return (x.how === "employee" ? 20 : x.how === "unclear" ? 10 : 0) + (x.strength === "match" ? 1 : 0); };
    if (!hit || rank(r) > rank(hit)) hit = r; // the strictest reading of any current job wins
  });
  return hit;
}

module.exports = { fromAgreement: fromAgreement, matchClient: matchClient, clientConflict: clientConflict, core: core };
