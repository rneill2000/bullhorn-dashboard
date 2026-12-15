// Who does this person work for right now, and how?
// Rachel's first question on every candidate: full-time at a health system
// (has to quit to take a contract) or a consultant (can roll off), and is the
// consultant at a competitor we recruit from.
//
// Input: current positions [{title, company, employmentType}] from LinkedIn,
// or a single {title, company} from Bullhorn.

// Firms Anura recruits consultants away from. Override with COMPETITOR_FIRMS
// (comma-separated) without a code change.
var DEFAULT_COMPETITORS = ["Evergreen", "Incisive", "Medix", "Tegria", "Nordic", "Pivot Point"];

function competitors() {
  var env = (typeof process !== "undefined" && process.env && process.env.COMPETITOR_FIRMS) || "";
  return env ? env.split(",").map(function (s) { return s.trim(); }).filter(Boolean) : DEFAULT_COMPETITORS;
}

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function competitorIn(company) {
  if (!company) return null;
  var list = competitors();
  for (var i = 0; i < list.length; i++) {
    if (new RegExp("\\b" + esc(list[i]).replace(/\s+/g, "\\s*") + "\\b", "i").test(company)) return list[i];
  }
  return null;
}

var HEALTH_SYSTEM = /\b(health|hospital|medical center|medical centre|clinic|health system|healthcare|medicine|children'?s|kaiser|mayo|ochsner|baylor scott|intermountain|advocate|ascension|providence|trinity|sutter|geisinger|banner|atrium|novant|sanford|essentia|allina|fairview|uw health|ucsf|ucla|nyu langone|mass general|brigham|cleveland clinic)\b/i;
var NOT_HEALTH_SYSTEM = /\b(healthcare it|health it|consult|consulting|partners|solutions|staffing|group|technologies|technology|systems corp|software|advisors|services|llc|inc\.?$)\b/i;
var CONSULT_FIRM = /\b(consult|consulting|partners|solutions|staffing|advisors|accenture|deloitte|cognizant|optimum|csi companies|huron|nttdata|ntt data|leidos|impact advisors|hcti|healthcare it)\b/i;
var CONTRACT_TYPE = /\b(contract|freelance|self-employed|self employed|independent)\b/i;
var EPIC_ROLE = /\bepic\b|\b(hb|pb|resolute|beaker|willow|cupid|radiant|ambulatory|inpatient|orders|clindoc|ase|optime|anesthesia|ehr|analyst|application)\b/i;

function isHealthSystem(company) {
  return !!company && HEALTH_SYSTEM.test(company) && !NOT_HEALTH_SYSTEM.test(company);
}

function classifyOne(p) {
  var company = (p.company || "").trim(), title = p.title || "", type = p.employmentType || "";
  var comp = competitorIn(company);
  if (comp) return { kind: "competitor", employer: company, competitor: comp, epic: EPIC_ROLE.test(title) };
  if (/self[- ]employed/i.test(company) || /self[- ]employed|independent/i.test(type)) return { kind: "independent", employer: "", epic: EPIC_ROLE.test(title) };
  var contract = CONTRACT_TYPE.test(type);
  if (isHealthSystem(company)) {
    // A health system that lists them as Contract, or a "consultant" title there, is a client engagement.
    if (contract || /\bconsultant\b/i.test(title) && !/\bfte\b|full[- ]time/i.test(title + " " + type)) return { kind: "engagement", employer: company, epic: EPIC_ROLE.test(title) };
    return { kind: "fte", employer: company, epic: EPIC_ROLE.test(title) };
  }
  var epic = EPIC_ROLE.test(title);
  // Full-time at a consulting firm in a non-Epic job (e.g. cloud support) is a day job, not consulting.
  if (/full[- ]time/i.test(type) && !epic && !/\bconsultant\b/i.test(title)) return { kind: "other_fte", employer: company, epic: false };
  if (contract || CONSULT_FIRM.test(company) || /\bconsultant\b/i.test(title)) return { kind: "consultant", employer: company, epic: epic };
  if (/full[- ]time/i.test(type)) return { kind: "other_fte", employer: company, epic: EPIC_ROLE.test(title) };
  return { kind: "unknown", employer: company, epic: EPIC_ROLE.test(title) };
}

var LEAD = { competitor: 5, fte: 4, other_fte: 3, consultant: 2, engagement: 2, independent: 1, unknown: 0 };

// Returns {type, label, detail, employer, competitor}
//   type: health_system_fte | competitor_consultant | consultant | independent | other_fte | unknown
function classifyEmployment(positions) {
  var ps = (Array.isArray(positions) ? positions : [positions]).filter(function (p) { return p && (p.company || p.title); });
  if (!ps.length) return { type: "unknown", label: "Ask: current employer unknown", detail: "", employer: "", competitor: null };
  var cs = ps.map(classifyOne);
  // Lead with the fact that matters most: a competitor, then a full-time job.
  var order = cs.map(function (c, i) { return i; }).sort(function (a, b) { return (LEAD[cs[b].kind] - LEAD[cs[a].kind]) || (cs[b].epic - cs[a].epic) || a - b; });
  var main = cs[order[0]];
  var others = order.slice(1).map(function (i) { return cs[i]; });
  var side = others.filter(function (o) { return o.kind === "consultant" || o.kind === "engagement" || o.kind === "independent"; });
  var sideText = side.length ? "also consults" + (side[0].employer ? " (" + side[0].employer + ")" : " independently") : "";

  if (main.kind === "competitor") return { type: "competitor_consultant", label: "Consultant at " + main.competitor, detail: "Competitor firm", employer: main.employer, competitor: main.competitor };
  if (main.kind === "fte") return { type: "health_system_fte", label: "Full-time at " + main.employer, detail: sideText, employer: main.employer, competitor: null };
  if (main.kind === "other_fte") {
    var epicSide = side.filter(function (o) { return o.epic; })[0];
    return { type: "other_fte", label: "Full-time at " + main.employer, detail: epicSide ? "also Epic consulting" + (epicSide.employer ? " (" + epicSide.employer + ")" : "") : sideText, employer: main.employer, competitor: null };
  }
  if (main.kind === "independent") return { type: "independent", label: "Independent consultant", detail: "", employer: "", competitor: null };
  if (main.kind === "consultant" || main.kind === "engagement") {
    var firm = main.kind === "consultant" ? main.employer : "";
    var client = main.kind === "engagement" ? main.employer : "";
    return { type: "consultant", label: "Consultant" + (firm ? " · " + firm : client ? " at " + client : ""), detail: "", employer: main.employer, competitor: null };
  }
  return { type: "unknown", label: main.employer ? "At " + main.employer + " · ask if full-time or contract" : "Ask: current employer unknown", detail: "", employer: main.employer, competitor: null };
}

module.exports = { classifyEmployment: classifyEmployment, competitorIn: competitorIn, isHealthSystem: isHealthSystem, DEFAULT_COMPETITORS: DEFAULT_COMPETITORS };
