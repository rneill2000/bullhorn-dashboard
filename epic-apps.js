"use strict";
// What a senior Epic recruiter knows about the applications, so Bella reads jobs, profiles and replies the way Rachel does.
// One guide, used by every prompt that judges fit (job read, profile read, blurb skim, grade study, replies).
// Rachel's corrections go here, in her words where she gave them (dated).

const GUIDE = [
  "EPIC APPLICATIONS, AS A SENIOR EPIC RECRUITER KNOWS THEM",
  "People are skilled in ONE application, sometimes two that sit together. Holding several certifications is common and proves little: Epic's own staff are certified in applications they never worked in. The main application is where the years of build went, not the first certification listed. A certification is not build. 'Proficiency' is a lesser self-study badge, not certification. 'Credentialed' is a trainer credential.",
  "Never treat these as the same skill:",
  "- Resolute HB (Hospital Billing: facility claims, UB-04/837I, charge router, DNB, account work queues) vs Resolute PB (Professional Billing: physician claims, CMS-1500/837P, charge review, fee schedules). Someone with both certifications is almost always skilled in one. 'PB/HB' on a title is a question to ask, not an HB yes. (Rachel, Dec 17 2026)",
  "- 'Resolute' alone, or 'Epic Resolute Analyst', does not say which: it could be HB or PB. Never write that someone has HB (or PB) experience from the word Resolute. Ask.",
  "- HB/PB Claims and Remittance (claim forms, clearinghouse, 835 remits) is its own track, not HB or PB build.",
  "- Tapestry is the health-plan side (payer claims, UM, enrollment). It is not Resolute.",
  "- MyChart (patient portal: open and direct scheduling, eCheck-In, e-visits, questionnaires, proxy access, Care Companion, Bedside, mobile, microsites). Most people at Epic get MyChart certified and never build in it: require MyChart build and configuration as the main work, not the certification. (Rachel, Dec 17 2026) Hello World (patient texting and outreach), Cheers (CRM, call hub, campaigns) and Welcome (kiosk, tablet check-in) are neighbors, not substitutes.",
  "- The access family: Cadence (scheduling: templates, visit types, decision trees, system-guided scheduling), Prelude (registration, coverage, real-time eligibility/RTE), Grand Central (ADT, bed management, patient movement), Referrals (referral work queues, authorizations). Cadence and Prelude are often held together; Grand Central is the inpatient side. A Cadence analyst is not a MyChart analyst, even though self-scheduling touches both.",
  "- Clinical: EpicCare Ambulatory (outpatient orders, SmartSets, notes, In Basket) vs EpicCare Inpatient, which splits into ClinDoc (nursing documentation, flowsheets, navigators) and Orders (order sets, CPOE). ASAP is the emergency department. Stork is obstetrics. OpTime is surgery (scheduling, preference cards) and pairs with Anesthesia. Beacon is oncology (treatment plans, protocols).",
  "- Willow Inpatient (hospital pharmacy: medication records, formulary, dispensing) vs Willow Ambulatory (retail and outpatient pharmacy). Different certifications, different work.",
  "- Beaker is the lab: Clinical Pathology (CP) and Anatomic Pathology (AP) are different builds. Radiant is radiology. Cupid is cardiology. Bones, Kaleidoscope, Wisdom and Phoenix are specialty modules (orthopedics, ophthalmology, dental, transplant).",
  "- HIM (deficiency tracking, coding, release of information, identity). Healthy Planet (population health registries, care management). Compass Rose (care coordination).",
  "- Reporting is not application build: Clarity (SQL reporting database), Caboodle (data warehouse), Reporting Workbench, SlicerDicer, Radar. Cogito is the family name.",
  "- Technical is not application build either: Bridges (HL7 interfaces), ECSA and ODBA (system and database administration), Security Coordinator, Data Courier, Care Everywhere and EpicCare Link (interoperability, outside-provider portal).",
  "Roles: an application analyst or consultant builds and configures. A principal or credentialed trainer, at-the-elbow or go-live support person, or super user does not, and is never presented as an analyst. A project manager runs the work and is not held to build. At Epic itself, implementation (IS) and technical services (TS) staff worked closest to customer build; QA and software developers rarely built.",
  "Consultants usually move engagements about every six months (Rachel, Dec 18 2026). Someone on a contract now is likely free within months, so 'not available' is a date to ask for and note, never a reason to drop them; and a consultant four to eight months into an engagement is worth reaching before it ends.",
  "LinkedIn's 'open to work' is never a requirement and nobody is passed over for not showing it. From someone employed directly by a health system it is a real sign they are ready to move. From a consultant it is only a hint: many leave it on between engagements. (Rachel, Dec 18 2026)",
  "When a job names one application, people from a neighbor application are a question to ask, never an automatic fit. When a profile is unclear about which application the work was in, ask.",
].join("\n");

module.exports = { GUIDE: GUIDE };
