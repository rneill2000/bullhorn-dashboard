# Test matrix — run before every merge

Rule: every row that can cost money or trust has an automated test or a recorded manual smoke.
If a bug escapes, add its row (and a failing test) BEFORE the fix.
Run: `node --test` (CI runs it on every PR; a red run blocks merge).

## Quick Capture

Axes: who (named / unnamed / colleague / ambiguous) · person type (candidate / contact) · job reference (none / clear / vague / tie / no jobs) · link result (confirmed / fallback / not confirmed) · content (normal / empty) · kind (note / task / job / opportunity)

| # | Case | Risk if wrong | Covered by |
|---|------|---------------|------------|
| Q1 | Note, no person named, client known | Note lands on a random contact | test: note with no named person asks who… |
| Q2 | Commit a note with no person | Silent fallback write | test: commit refuses a note with no person… |
| Q3 | New job, no hiring contact | Random contact on a job | tests: new job … / commit refuses a new job… |
| Q4 | Opportunity, no contact | Random contact on a deal | test: opportunity with no contact… |
| Q5 | "Send Peter X" (colleague, first name, no company) | Task linked to a client named Peter | test: internal to-do about a colleague… |
| Q6 | Colleague full name vs client contact sharing first name | Wrong link either way | test: colleague full name is internal… |
| Q7 | Candidate note, clear job hint, 2 submissions | Note on the wrong job | test: candidate note is matched to the submission… |
| Q8 | Candidate note, vague hint ("his analyst role") | Guessed job | test: vague job hint asks which job… |
| Q9 | Two jobs equally match the hint | Guessed job | test: tied job hint asks |
| Q10 | Note with no job hint | Note forced onto a job | test: note with no job hint stays on the person only |
| Q11 | Candidate with no submissions but a hint | Question with no options / crash | test: candidate with no submissions stays person-only |
| Q12 | Contact note, hint matches the client's open job; closed job ignored | Note on a closed req | test: contact note links to the client's open job… |
| Q13 | Job link confirmed on read-back | Reports success that didn't happen | test: commit writes the note on the person AND the job… |
| Q14 | Job link missing on read-back | Silent missing link | test: commit flags the entry if Bullhorn does not show… |
| Q15 | jobOrders association fails, NoteEntity fallback works | Link lost | test: falls back to NoteEntity… |
| Q16 | Same job listed twice | Duplicate link calls | test: duplicate job ids link once |
| Q17 | Empty note text | Blank note in Bullhorn | test: empty note is refused… |
| Q18 | Person picked by hand later | Jobs never load | test: picking a person by hand loads their jobs… |
| Q19 | Source still has a "most recent contact" fallback | Regression | test: no 'most recent contact' fallback… |
| M1 | Manual smoke after deploy: paste the Bryce/Jonathan/Skagit/Peter sample, write Bryce's note, open job 336 in Bullhorn | Real API differs from fakes | Record date + result in the PR |

## Submittal Forge (rows for the v2 work — tests land with the code)

Axes: owner (mine / other) · status (internal / client-submitted / closed) · client (same / different) · rate (match / mismatch / missing) · resume (default / client-tailored / none) · availability date (past / today / UTC-midnight) · comments (labeled / HTML / internal note / empty)

| # | Case | Risk |
|---|------|------|
| F1 | Comments contain "Pay Rate: 120 at 1099" | Pay rate to client |
| F2 | Comments start "Hi Peter…" / references / C2H | Internal note to client |
| F3 | HTML comments with inline labels | Markup in email; missed bill rate/location |
| F4 | No labeled Why Me | Raw dump sent |
| F5 | Bill rate differs from live Bullhorn | Wrong rate to client |
| F6 | Submission client blank, job has client | No recipients / wrong client |
| F7 | Two jobs same client, different owners | Two owners pitch one candidate |
| F8 | "Mine" filter on owner A, other row is owner B's | Badge hidden |
| F9 | Same client, other submission already client-submitted | Duplicate submittal (red) |
| F10 | Same client, rates differ | Two rates to one client (red) |
| F11 | Same client, resume from the earlier draft | Client gets two résumé versions |
| F12 | Client-tailored PDF for a different client | Wrong cut sent |
| F13 | date_available 2026-10-01T00:00:00Z | Off-by-one date |
| F14 | Availability in the past | Stale date to client |
| F15 | Draft already exists | Duplicate drafts |
| F16 | Bill rate and Why Me fields blank, labeled note has both | False "missing" / Forge rate check blocked | test: blank bill rate and Why Me come from a labeled note |
| F17 | Bill rate field and Why Me already filled | Note overwrites a real value | test: a filled bill rate field and a filled Why Me are not replaced |
| F18 | Note is prose, or Why Me label is empty | Invented Why Me or a calculated rate | test: prose and an empty Why Me label do not invent text |
| F19 | Two notes disagree; one note is linked to the job | Wrong job's rate or Why Me | test: disagreeing notes are not guessed |
| F20 | W-2 2/3, 1099 3/4, VMS only on W-2, site lead $5 | Wrong split, or a rate invented to make it match | test: Dan's split checks |
| F21 | Live Bullhorn bill field blank, note has the rate | Draft blocked as a mismatch | test: a blank Bullhorn bill field does not block |
| F22 | Why Me note also contains another client's recruiter note, or that note is a separate Bullhorn note | Internal note in the client email | test: Why Me from notes never includes an internal or other-client note |
| F23 | Open one Forge row, then another before the first preview returns | Previous candidate's draft stays on screen | test: preview race cannot show the previous candidate |
| F24 | Why Me names Lahey, SSM, CHRISTUS, or University Hospitals as past experience, and the same note has a client-label recruiter line | Experience deleted, or the recruiter line left in | test: Frary Why Me keeps experience and drops the other-client note |
| F25 | Positive reference on file; recruiter has not checked one | Reference included automatically | test: a reference is offered and left out until it is picked |
| F26 | Quote names the writer and their hospital, plus email, phone, and a LinkedIn URL | Writer or organization reaches the client | test: the reference guard strips the writer, the hospital, and contact details |
| F27 | No explicit title on the reference | A guessed job title | test: a missing title stays Former manager |
| F28 | Negative reference, or a note that is only "collecting references" | A bad quote or recruiter logistics in the email | test: negative and logistics notes are not offered |
| F29 | Recruiter picks are saved | Selection written to the Neon mirror | test: reference picks use the session database |
| F30 | Quote names the candidate and the writer in different sentences | Candidate name removed | test: the candidate name survives and a broken sentence is dropped |
| F31 | Writer's name sits in the middle of a sentence | Broken English in the client draft | test: the candidate name survives and a broken sentence is dropped |
| F32 | Recruiter edits the quote and types the writer's name | Writer name returns in the draft | test: the candidate name survives and a broken sentence is dropped |
| F33 | Reference note is a web form with a hello preamble, labels, and a footer | Form boilerplate in the client email | test: a reference web form keeps a short recommendation and the writer's title |
| F34 | Form has a job title such as Epic Billing Applications IT Supervisor | Role shown as Former manager | test: a reference web form keeps a short recommendation and the writer's title |
| F35 | Org name sits after a determiner ("for any {hospital} looking to hire") | "any a health system" | test: a reference web form keeps a short recommendation and the writer's title |
| F36 | Recommendation is a long paragraph with a thank-you close | Full paragraph in the draft | test: a reference web form keeps a short recommendation and the writer's title |
| F37 | Quote says the candidate is leaving because of layoffs | Departure reason in the client email | test: a reference web form keeps a short recommendation and the writer's title |
| F38 | Role is "{hospital} Billing Applications IT Supervisor" | "a health system" left in the role | test: a redacted role drops the org, and praise survives a departure clause |
| F39 | Occupation is a department such as Technical Services, or the title is under job_title | Role falls back to Former manager | test: a redacted role drops the org, and praise survives a departure clause |
| F40 | Quote names the hospital twice, then praises the candidate | "a health system" twice, or the writer's job as the quote | test: a redacted role drops the org, and praise survives a departure clause |
| F41 | "sorry to see him go, he was our best Cadence analyst" | Praise deleted with the departure clause | test: a redacted role drops the org, and praise survives a departure clause |
| F42 | Layoff or RIF in the same sentence as praise | Layoff reason kept | test: a redacted role drops the org, and praise survives a departure clause |
| F43 | Location is "Milliken, CO" with Hourly glued on or on the next line | "Milliken, COHourly" | test: location does not keep a pay type stuck to the state |
| F45 | "Why Me?:" with a question mark parses as the Why Me section; a label-looking line is never taken as the candidate name (David Warner, 2026-10-13) | `forge.test.js` F45 | A |
| F46 | Bill-rate mismatch has a one-click fix: /bill-rate writes the confirmed rate to the Bullhorn submission (customText10), then Create re-runs and the live guard re-checks — the guard itself has no bypass; blank rate or no confirm → nothing written | `forge.test.js` F46 | A |
| F47 | VMS fee comes only from the job's client, never from candidate notes (notes about a Lahey role charged HWL 2.5% against a Memorial Hermann submission); rate-split mismatch reads as an advisory | `forge.test.js` Dan's split | A |
| F48 | Send back to recruiter: reason required; Bullhorn note on the candidate linked to the job, email with the reason to the submitting recruiter (never a client, no Bullhorn task); queue row shows Returned until a new draft or Mark resolved | `forge.test.js` F48 | A |
| A1 | File attachments archive: every record's Bullhorn attachments listed into crm.file_attachment, bytes stored once on the FILES_DIR volume, deleted attachments kept as metadata but never downloaded or listed, served inline behind login from disk (live Bullhorn fallback), entity whitelist, resumable sweep | `files.test.js` | A |
| F44 | Mark client submitted alerts the candidate's relationship owner (Bullhorn candidate owner) by email with candidate, job, client, who submitted; skipped when the owner is the submitter; a failed/missing alert never fails the status write and the UI says what happened | `forge.test.js` F44 ×3 | A |
| M2 | Manual smoke: create draft with PDF, open in Outlook, confirm PDF name and that nothing was sent | Real Graph/attachment behavior |
| M5 | Manual: Forge → Owner All → Chris Frary / Memorial Hermann SBO Analyst. Why Me from notes must not include the University Hospitals recruiter note. Then click Jake Given (Cook Children's) as soon as Frary's draft is up; the panel must not keep Frary's draft while Jake is selected. | Stale note or stale preview | Record date + result in the PR |
| M4 | Manual: open Forge on Internally Submitted Frary 886 and Jake Given 856. Blank bill rate / Why Me should show the note value labeled "from notes". A filled field stays. Digest JSON for those rows should not list them under missing. | Real note text differs from the fixtures | Record date + result in the PR |

## LinkedIn warm graph

Axes: key (email / LinkedIn URL / name+company / company only) · uniqueness (one record / two records) · company (exact / fuzzy / generic)

| # | Case | Risk if wrong | Covered by |
|---|------|---------------|------------|
| L1 | Two candidates share an email | Connection pinned to a guessed person | test: email match is high and unique |
| L2 | Name matches, company does not | Name-only match | test: unique name plus exact company is medium; name alone is not a match |
| L3 | Name matches two fuzzy companies (Epic Systems and Epic Games) | Guessed employer | test: fuzzy company is low, and two fuzzy companies are not a guess |
| L4 | Self-employed / Health as a company | Every generic row sticks to a client | test: client company match … skips generic labels |
| L5 | Badge or status payload includes the connection email | Personal graph leaves the app | test: badge payload never includes the connection email |
| L6 | Tools page offers a connection export | Full graph download | test: dashboard surfaces do not add a connection export |
| L7 | Connections.csv of 26k rows stays on one HTTP request through ingest and match | Edge returns 499; the browser shows Failed to fetch after the rows have landed | test: upload acks before matching and status stays readable |
| L8 | The upload response is lost after the server has accepted the file | UI shows Failed to fetch for a job that is still matching | test: a dropped upload response follows the running job |

## Clients page placement counts

Axes: company id shape (integer / numeric string / `{id}` / bare id) · where the company lives (placement column / placement.clientCorporation / jobOrder.clientCorporation / jobs.client_id) · person (client corporation vs client contact) · status (Actively On Contract / anything else)

| # | Case | Risk if wrong | Covered by |
|---|------|---------------|------------|
| C1 | query/Placement stores no company id; the job's clientCorporation is an integer, a numeric string, or a bare id. A client contact id is also present. | Clients page shows 0 placed consultants while Placements shows the active rows | test: active placements join to clients across real id shapes |
| C2 | Neon placements/jobs query mentions is_deleted, and that column is missing | The placement query throws, the error is swallowed, and the counts stay 0 | test: client placement SQL does not require is_deleted |
| M6 | Manual: Clients summary "Placed Consultants" equals Placements "Total Active". "Clients w/ Placements" equals the distinct companies on those active rows. | Counts still disagree after deploy | Record date + result in the PR |

## Live toasts and session host

| # | Case | Risk if wrong | Covered by |
|---|------|---------------|------------|
| T1 | Forge Create gets HTTP 200 created:false (no mailbox / missing Graph scope) | Red toast reads as a crash; copy-the-email panel is the instruction | test: soft outlook failure does not raise an error toast |
| T2 | Forge Create or Capture Commit while the session is dead (401) | "Sign in required" error toast on top of the login redirect | test: sign-in redirect does not also toast |
| T3 | Capture commit HTTP 200 with some results ok:false | Red "N written, M failed" for a partial write | test: partial capture commit uses a warn toast |
| T4 | Bullhorn callback host is *.up.railway.app, user is on dashboard.anuraconnect.com | Session cookie stuck on the railway host | test: production callback host hands the session to the custom domain |
| T5 | Deploy or process restart while the bh_session cookie is still inside 24h | Everyone is sent back through Bullhorn login | test: a session saved in Postgres is restored by a new process |
| T6 | Session table created on the Neon Bullhorn mirror (DATABASE_URL) | App login rows mixed into the Bullhorn clone | test: the Neon Bullhorn mirror is not the session database |
| M3 | Manual: Forge Create with Outlook disconnected — yellow panel, no red toast. Expired session on Create or Write to Bullhorn — login page, no red toast | Real cookie / Graph behavior | Record date + result in the PR |
| M5 | Manual: log in on dashboard.anuraconnect.com, redeploy or restart the Railway service, reload. Still signed in. Forge and Mail still see that user. Log out, restart, still logged out. Confirm app.user_sessions is on Railway Postgres, not Neon. | Real cookie and Railway Postgres | Record date + result in the PR |

## Anura Connect Card (card.js)

Axes: viewer (client / candidate / recruiter / link scanner) · link (valid / unknown / revoked / job closed) · scope (same job+client / other job / other client / client-rejected) · rate (matches Bullhorn / differs / Bullhorn down) · candidate text (clean / contact / pay)
Route tests need Postgres: CI sets CARD_TEST_DATABASE_URL (postgres service in test.yml).

| # | Case | Risk if wrong | Covered by |
|---|------|---------------|------------|
| K1 | Token alphabet | Link spells a word or trips Forge's pay/1099/W2 guard | card.test.js K1 |
| K2 | Card line placement / preview placeholder | Link missing or broken in the email | K2, forge.test.js K20 |
| K3 | Candidate types phone/email/link/handle/pay | Client contacts candidate directly; pay to client | K3, K15 |
| K4 | Job filled/closed/deleted | Old Card keeps circulating | K4, K13 |
| K5 | SVG or non-image upload | Script served from our domain | K5, K15 |
| K6 | Full references | Referee name/phone/email, layoffs or pay reach a client | K6 |
| K7 | Comparison scope | Client sees another client's or another job's candidates | K7, K11 |
| K8 | Client JSON | Bullhorn ids, contact emails, owner leak | K8 |
| K9 | Rate differs from Bullhorn / Bullhorn down | Stale or wrong rate shown to a client | K9 |
| K10 | Recruiter updates rate | Rate typed by hand instead of read from Bullhorn | K10 |
| K11 | /c, /photo, /resume for out-of-scope id | Data from another job | K11 |
| K12 | Unknown / revoked token | Revoked link still works | K12 |
| K14 | Recruiter or link scanner opens | False "client opened" alerts | K14 |
| K15 | Candidate edits before approval | Unreviewed text/photo reaches a client | K15 |
| K16 | Expired / revoked edit link | Old link edits a profile | K16 |
| K19 | Public path allowlist | Recruiter pages exposed without login | K19 |
| K20 | Forge draft with Cards | Card minted for a blocked draft; Card failure blocks a submittal | forge.test.js K20, K20b |
| KM1 | Manual smoke after deploy: Forge draft on a real submission, open the Card logged out on a phone, check rate and résumé | Real data differs from fakes | Record date + result in the PR |
| K31 | Health system page (one client): roles, managers, consultants, Cards opened from it | Another client's candidates, unsent drafts, or manager contact details reach a client | card.test.js K31 |
| K32 | Forge blocks a résumé with an email, phone or LinkedIn link; a scanned PDF needs the recruiter's confirmation | forge.test.js |
| K33 | VMS client: draft goes out with no Card link and a note saying why | forge.test.js |
| K34 | Card holds back a résumé/document with contact info, alerts the recruiter once, and shows it again when Forge sends a clean one; recruiters can't add one | card.test.js |
| K35 | VMS clients (by name rule or recruiter toggle): no Cards, no system link, existing links close; unticking restores them | card.test.js |
| RG1–RG6 | Résumé contact rules: own vs other contacts, Anura numbers allowed, scans unreadable | resume-guard.test.js |
| K36 | Manager link: only their roles, greeted by name, no team roster, Cards on other managers' roles unreachable, open alert names them | card.test.js |
| K37 | Interview/pass from a Card: validation (action, future times, listed reasons), recruiter clicks never recorded, double-click guard, recruiter + account lead emailed with times in the client's zone, undo, team link asks for a name, shown on Card, compare, health page and Cards page | card.test.js |
| K38 | Logo from a web link: https only, public addresses only (re-checked on redirects), images only | card.test.js |
| K39 | Demo link in a client's branding: their name/logo/color, made-up candidates, no consultants, nothing real, revocable | card.test.js |
| K40 | Anura contact photo URL from anuraconnect.com/about by name (aliases; none for "Anura Connect") | card.test.js |
| K41 | Career: health systems from Bullhorn work history + Anura placements (merged, newest first, consulting firms left out); Former Epic only from Epic itself | card.test.js |
| K42 | LinkedIn (from Bullhorn only when clearly theirs; candidate/recruiter entry wins, profile links only) and Epic skills chips | card.test.js |
| K43 | Account manager phone: Bullhorn, else their Submittal Forge signature | card.test.js |
| K44 | Bullhorn → Cards: a client-facing submission with no Card gets one (Forge guards, rate checked, no references, no email) | forge.test.js |
| K45 | Bullhorn → Cards: a résumé with contact info is left off the auto Card | forge.test.js |
| K46 | Client decisions → Bullhorn: note linked to the job, stage moves forward only, Undo restores, passed candidates stay visible as Passed | card.test.js |
| K47 | Daily digest: client activity on Cards (decisions with Bullhorn stage, Cards opened, health system pages), scoped to the recipient's jobs | digest.test.js |
| K48 | Résumés side by side: PDF viewer files served same-origin (two fixed files only) | card.test.js |
| K49 | Setup check: team mobile/phone/title/photo, clients with open jobs and no owner, résumé tool connection | card.test.js |
| K50 | Account manager = client company owner in Bullhorn (cached daily, falls back to open-job owner); team mobiles drive Text; no placeholder photo | card.test.js |
| K51 | Hide a submittal from the client (Card, comparison, health page) and show it again; Placed shows as Hired | card.test.js |
| K52 | Résumé tool gets a candidate's Card setup link with the shared key (503 unset, 401 wrong key, 404 unknown candidate) | card.test.js |
| K53 | Bullhorn relay for the résumé tool: shared key, allowlisted reads and PDF upload only, dashboard token, one re-sign-in on 401 | bh-relay.test.js |
| K54 | Candidate Card edit page shows the LinkedIn link already on file (résumé tool or Bullhorn) instead of asking for it | card.test.js |
| K55 | Keep a submission off the client's pages before a Card exists (Bullhorn sync skips it); Hide holds it, Show again and a Forge Card lift it | card.test.js, forge.test.js |
| K56 | Availability is a date: Forge and the Card editor take a date; timeframes are converted or refused; clients read "Nov 18" or "Immediately" | forge.test.js, card.test.js |
| K57 | Reply Desk "Open in LinkedIn" never puts a Unipile inbox tag (CLASSIC_, RECRUITER_) in the address; Recruiter chats open the Recruiter inbox | reply-desk/thread-url.test.js |
| K58 | Recruiter seat open elsewhere: sourcing signs out the other Recruiter sessions and retries once, at most every 5 minutes | unipile.test.js |
| K59 | LinkedIn limits: a 429 stops the work and is named to Rachel, profile reads are paced, drafts are reused until the thread changes | unipile.test.js, sourcing-engine.test.js, reply-desk/bot.test.js |
| K60 | Sourcing reads title, must-haves and internal notes before the public posting (#328 was searched as Inpatient) | sourcing-engine.test.js |
| K61 | Job picker lists every open role with Find people / Review, searchable by title, client or number; extensions left out | job-picker.test.js |
| K62 | PM roles rank real project managers first; no PM work on record is out; leads and Epic installers are a maybe at most | a-score.test.js |
| K63 | Sourcing skims every blurb first and opens only people who could fit; unclear blurbs stay in, a failed skim skips nobody, profiles are never read twice | blurb-triage.test.js |
| K64 | Job description opens on the review page, escaped, and flags a public posting that differs from the internal one | review-ui.test.js |
| K65 | No pay, client name, pitch or "interested?" in a message; no introduction for people in Bullhorn or 1st-degree; a draft still appears with the AI down | message-writer.test.js |
| K66 | Review is one person at a time, Yes or Skip; one message per job with {firstName}; changing it updates people waiting, never an edited or sent one; a possible client can't get a Yes | review-ui.test.js, message-writer.test.js, sourcing-db.test.js |
| K67 | Searches start with job titles, Rachel's 1st connections first, then keywords | sourcing-engine.test.js |
| K68 | Profiles already read are checked for every new job before LinkedIn is searched | sourcing-engine.test.js |
| K69 | LinkedIn people are tied to Bullhorn by profile link or employer, never name alone; recent Bullhorn outreach shows on the person | sourcing-overlap.test.js, sourcing-db.test.js |
| K70 | "Tell Bella" on a list: the note is kept for the job, clear misses come off now (undoable), and every later search follows it; a failed check takes nobody off | role-notes.test.js, sourcing-db.test.js |
| K71 | Everyone Bella sees is kept for good, searchable, downloadable as a safe spreadsheet; a profile older than 90 days is read again before she suggests them | people-db.test.js, sourcing-db.test.js, sourcing-engine.test.js |
| K72 | Out of LinkedIn profile reads: the strongest search results still reach Rachel, as a maybe marked not fully read | sourcing-engine.test.js |
| K73 | Credentials in a LinkedIn name ("Stellmacher PMP") don't hide a Bullhorn match; same name already on this job counts as them | sourcing-overlap.test.js |
| K74 | People who already work at Anura or Carex are never suggested | blurb-triage.test.js |
| K75 | Every card has a bio and work history; full search results are used as the profile, so LinkedIn's daily read limit isn't spent | review-ui.test.js, sourcing-engine.test.js |
| K76 | Send now: personal message to 1st-degree, InMail to others, spaced out, stoppable; never twice, never to a client or someone on the job; only Rachel can send | message-sender.test.js, review-ui.test.js |
| K77 | Bella looks at LinkedIn every 20 minutes (8am-6pm; hourly from 7am and until 9pm) and whenever Grok asks, not only when pinged; a closed conversation comes back when they write again; anyone on a job list shows even if a client contact shares the name; a limit is said out loud | reply-desk/pull.test.js, sourcing-db.test.js |
| K78 | Every person on a list has their name from LinkedIn; without one they don't go on it (blank names skip the duplicate and Bullhorn checks) | sourcing-engine.test.js |
| K79 | Every card says if they're in Bullhorn and answers "Reached out before?": who and when from all of Bullhorn and Bella's messages, or where we looked and what we can't see | review-ui.test.js, sourcing-db.test.js |
| K80 | Connection, Bullhorn and earlier outreach show for every person in every view (card, Board, Table, pop-up, All people), in the same words; unknown is said, never left blank. Nobody reads as "not contacted" until the team's Anura Recruiter has been checked for them | review-ui.test.js |
| K81 | An open page that's out of date refreshes itself; if something is half typed it keeps it and shows a bar to refresh | review-ui.test.js |
| K82 | The team check: "not messaged" only for someone found in the team's Recruiter and not among the people it messaged; not found stays unchecked; same name only says so; a project for this job is a hard stop once messaged | team-check.test.js |
| K83 | While Bella is in the team's account nothing else uses LinkedIn; she always goes back, also after a crash or restart; if she can't, nothing sends from Recruiter until she does | team-check.test.js, unipile.test.js |
| K84 | Inbox checks and "which Recruiter account are we in" always ask LinkedIn now, never a saved copy (the service may answer from one up to an hour old) | unipile.test.js, team-check.test.js |
| K85 | A good person who isn't free now is asked when they will be and for a resume for our pipeline; trainers, uncertified people and flat nos are not | reply-desk/bot.test.js |
| K86 | Every reply shows who wrote it: title, employer, bio, work history, certifications, connection, Bullhorn and the job it's about; two people with one name show nothing rather than the wrong person | reply-desk/who.test.js, sourcing-db.test.js |
| K87 | Nobody at a client gets through because the client is filed under another name (Exact Sciences = Abbott, MaineHealth, NGHS): names on signed agreements count, and "Works for a client" on a skip blocks that employer for every job until it's undone | client-match.test.js, sourcing-db.test.js |
| K88 | Every LinkedIn message goes into Bullhorn once, both directions, on the person and the job, dated when it was sent; a note that may have gone in is never written again; one already made by hand or by the morning logger isn't repeated | bullhorn-log.test.js, sourcing-db.test.js |
| K89 | Everyone messaged gets a Bullhorn record with their profile, email and cell; Bullhorn is searched live first; a same-name person is asked about, never guessed; existing email and phone are never overwritten | bullhorn-log.test.js, sourcing-db.test.js |
| K90 | No message goes out unread: every Send opens the exact words, who gets them and how; edits on that screen are what's sent; only the people shown are sent to | review-ui.test.js, message-sender.test.js |
| K91 | Urgent jobs are searched again twice a day and hot ones once, in work hours, for people not judged for that job yet; it stops when the job is covered, closed or on hold, or 20 people are already waiting | sourcing-db.test.js |
| K92 | What Grok hears about a job (rejection, must-have) waits on Today once; only Rachel's tap changes who Bella looks for; Grok can't decide it itself | grok-news.test.js, sourcing-db.test.js |
| K93 | A resume from LinkedIn or the inbox is saved on the right person's Bullhorn record as the original file, fills only blanks, is kept here too, and goes once to the recruiter on the job, only at Anura; one in someone else's name is held; contracts and invoices are left alone | resumes.test.js, sourcing-db.test.js |
| K94 | Files reach Bullhorn: base64 with fileType SAMPLE, the raw form if that's refused, never a second copy after a timeout; every upload in the dashboard uses the one path | bh-file.test.js |
| K95 | When a candidate says when they're free ("not until March"), that date goes on their Bullhorn record once, with a note in their own words and what the record said before; a month alone is the 1st, "end of" is the last day, otherwise the closest date; Rachel's words and job start dates never count; only on a record we're sure is theirs, never one matched by name alone; Today lists who is coming free | availability.test.js, sourcing-db.test.js |
| K96 | A LinkedIn daily limit slows Bella down instead of stopping her: each kind of request is held on its own and tried again every 15 minutes; a conversation that can't be opened still shows who wrote and what they said, drafted from our own copy and never sent without Rachel; InMails keep going when connection lookups are used up; sourcing leaves 25 lookups a day for sending | unipile.test.js, message-sender.test.js, profile-budget.test.js, reply-desk/pull.test.js, reply-desk/bot.test.js |
| K97 | An Urgent job that is Accepting Candidates starts by itself however old it is, one at a time; urgent but closed, covered or on hold does not, and hot does not | sourcing-db.test.js |
| K98 | Our own sends never open the conversation: the event says the message is ours, so it is noted and nothing is read (each send used to cost two of the day's conversation reads, which is what stopped replies being opened); a late notice about our own message can't hide their newer reply | reply-desk/bot.test.js |
| K99 | The scheduling link books Anura's recruiters, not Rachel: every draft that sends it says the call is with our recruiting team | reply-desk/bot.test.js |
| K100 | Never reach out to a DNU: one check (do-not-contact.js) is asked before a first message, a reply (draft, send, auto), a follow-up bump, and an email, text or invite handed to Grok. It reads their own Bullhorn record and anyone with the same name, however the status is worded; a same-name DNU holds the message; if the check can't run, nothing is sent | do-not-contact via sourcing-db.test.js, reply-desk/bot.test.js, message-sender.test.js, client-match.test.js |
| K101 | A consultant on contract at a client is fine to recruit only when LinkedIn marks that job contract, freelance or self-employed. A 'consultant' title alone is locked until Rachel confirms; full-time, part-time or unmarked staff at a client are blocked | client-match.test.js, sourcing-engine.test.js |
| K102 | The network page (/join): public form in, nothing out. Robots and floods are dropped; answers come only from fixed lists; a resume is judged by its contents and size; nothing reaches Bullhorn until Rachel taps Add, then once, on a record found the careful way (a same-name match is asked about); only the page and its form are open without a login; hidden from search engines | network-join.test.js, sourcing-db.test.js |
| K103 | Someone in Bullhorn with no LinkedIn link can get the same approved words by email: it waits on Today for Rachel, never goes to a DNU, a do-not-email record or a record with no email, is written once (one email at a time to a person who is on two jobs), and when Grok sends it the job list shows sent by email and Bullhorn gets an Email note; email rows aren't bumped on LinkedIn | sourcing-db.test.js |
| K104 | A certification alone never makes an A for an analyst job: someone certified in the job's app with no build there on record is a maybe with a question to ask; the app being their main work ranks first; a LinkedIn read's build date counts only for the app it was read for; PM jobs are not held to build. Bella also reads Bullhorn people certified in the job's app who have no grade (resume and notes, once, kept), never C/D or DNU | a-score.test.js, sourcing-engine.test.js |
| K105 | Bella reads the job's fields and every team note filed on the opportunity, keeps her must-haves and key points, and the job sheet shows them with where they came from and a way to correct her | sourcing-engine.test.js, review-ui.test.js |
| K106 | Today is one card per person: a LinkedIn reply, an email and a text to the same person are steps on one card with one open at a time; a reply already sent is not asked for again; a person with nothing left is off Today. After a reply with contact details Bella queues one follow-up (email, or a text only when a phone number is all there is) | today.test.js |
| K107 | The firms with the best consultants (Medix, Evergreen, Incisive; Pivot Point second) get their own LinkedIn search on every job, are always opened from the blurb unless a clear no, and rank higher | a-score.test.js, sourcing-engine.test.js |
| K108 | When Recruiter search fails for any reason, the same searches go through regular LinkedIn search on the personal sign-in; Recruiter is left alone for 30 minutes and then tried again; cursors never cross between the two; the finished line says which was used and why; a server error from Unipile says where to look | sourcing-engine.test.js |
| K109 | A resume goes to the recruiter only when it could fit the job: not when Rachel marked the person not a target, and not when the resume doesn't show the job's application (a PB analyst for an HB job). It is still saved in Bullhorn and Today says why it wasn't sent. The note says when the resume came from a reply to our LinkedIn message | resumes.test.js |
| K110 | Bella knows the Epic applications (one guide in every prompt that judges fit: job read, profile read, blurb skim, grade study, replies). Replies draw on the job's real facts (fields, internal notes, team notes, her own read; never the client's name) and on a resume the person sent, which outranks LinkedIn. An urgent role never gets the scheduling link. Someone not free now is asked for a resume, not screened. Hard rules read a person's own titles, not any word in their profile | sourcing-rules.test.js, reply-desk/bot.test.js |
| K111 | No means no: when their last message turns us down and asks nothing about the role, the draft is a one-line thank-you, enforced in code even if the model writes a pitch. A job that is covered or closed is never offered. 'Resolute' alone is never read as HB | reply-desk/bot.test.js |
| K112 | A message that went out another way (sent from Rachel's own Outlook) can be marked sent by email: it leaves "didn't send" and Bullhorn logs it as an Email | sourcing-db.test.js |
| K113 | The firm watch: Bella looks at one of the best firms a day (Medix, Evergreen Healthcare Partners, Incisive, Health Data Movers; Pivot Point Consulting second), keeps everyone who works there now, counts who is new this week, and Today lists them with whether they are in Bullhorn, messaged before, a 1st connection or DNU. A failed look loses nobody and is tried again in an hour. EvergreenHealth (a hospital) is not the firm | sourcing-db.test.js, sourcing-engine.test.js, today.test.js, a-score.test.js |
| K114 | Bella always works from the whole job: one brief (fields, internal description, every team note, public posting last, her own read) feeds the search, the first message and every reply, with the client's name left out of anything written to a candidate. Everyone kept is checked against the job's must-haves and a clear miss is flagged on the card, never hidden. The job sheet says when she read the job and when it has changed since | sourcing-engine.test.js, message-writer.test.js, reply-desk/bot.test.js, review-ui.test.js |
| K115 | Bella never asks the certification question in a reply (certified in which applications, certification or proficiency). When fit is unclear she asks for a resume. If the model asks anyway, the question is taken out in code | reply-desk/bot.test.js |
| K116 | The firm watch reaches past one search's limit: each look at a firm asks a different way in turn (ten pages each), the list is everyone any look found, and a failed look doesn't use up its turn | sourcing-db.test.js, sourcing-engine.test.js |
| K117 | Open to work on LinkedIn: read from Recruiter's own flag and its open-to-work filter (never guessed, never from regular search), shown on the candidate card and in the firm lists, counted in the finished line, ranked a little higher, dropped after 30 days for remembered people, cleared at a firm when they close it, and never shown as a reason to contact a DNU | sourcing-engine.test.js, review-ui.test.js, sourcing-db.test.js, today.test.js |
| K118 | The firm watch reads every page of the open-to-work results, and a look only clears the mark from people it saw and did not confirm | sourcing-db.test.js |
| K119 | Consultants move about every six months: the firm watch keeps when each person began their current role, says how long they've been in it and when six months is up (only for a role begun in the last year), counts who is four to eight months in, and lists them after the open-to-work people. Bella's Epic guide carries the same rule. "Look now" starts in the background | sourcing-engine.test.js, sourcing-db.test.js, today.test.js |
| K120 | Open to work never excludes anyone. It lifts a health-system employee more than a consultant, and the card says which it is: a real sign for an employee, a hint for a consultant | a-score.test.js, review-ui.test.js |
