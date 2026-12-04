---
name: site-indeed
description: How to apply on Indeed (indeed.com, smartapply.indeed.com) with BrightStar Bid Bot — hosted "Apply on Indeed" the bot can submit vs external company links it never submits, Grab & auto-apply, rate-limit care. Use when an apply tab is on indeed.com, the user wants Indeed grab, or an Indeed row pauses.
---

# site-indeed

**Hosts:** `*.indeed.com`, `smartapply.indeed.com` · **Adapter:** `indeed` · hosted/external: `indeed.js`
**Batch (Generate + Apply):** hosted rows → bot submits. External rows (board "Indeed external")
→ bot fills with submit **withheld** and pauses → Claude finishes on the employer ATS if the profile allows.
**Login:** Indeed account in the Chrome profile.

## Flow
1. Rows from the sheet, or the user selects a job in Indeed search and Claude clicks
   **Grab & auto-apply** (`#indeedGrabApply`) / **Grab to queue only** (`#indeedGrabOnly`).
2. Hosted (SmartApply): contact → resume → screener questions → review → Submit.
   Confirmation: "Your application has been submitted".
3. External ("Apply on company site"): follow to the employer site → that host's skill →
   submit only if the profile allows → **Mark applied ✓** → Start.

## Known blockers
| Symptom | Class | Fix | Added |
|---------|-------|-----|-------|
| Cloudflare / "verify you are human" | H | User solves; slow down for the rest of the session | 2026-11-13 |
| Required screener with no Q&A match | A | Answer truthfully / ask; save to Q&A bank | 2026-11-13 |
| External link | P/N | Bot never submits; Claude finishes on employer ATS if allowed | 2026-11-14 |
| SmartApply opens straight at **Review** with the resume Indeed stored from an earlier application; "Edit resume" / "Add supporting documents" in the review preview frame don't respond and `/form/resume-selection-module/...` redirects back to review | P | The stored file is still the person's real resume → submit with it (log it). Confirmation = "has been submitted!" on `/form/post-apply` (C.A.S.E. #149, Avash) | 2026-11-23 |
| SmartApply employer questions: `fill_form` text doesn't persist (React) | P | Set textareas / text inputs with the native value setter + `InputEvent('input')` + change + blur; some "describe…" questions are `<input>` not `<textarea>`. Custom selects (Ethnic Background) = click → clear the search box → click the option. Review page can carry a **visible reCAPTCHA** that keeps Submit disabled → human (`Q<n>`), park the row (Fathom #203) | 2026-11-23 |
| Indeed pre-fills its auto-generated **"Are you located in Remote?"** with No | answer | Set it to **Yes** for remote-only profiles (user Q56, 2026-12-02; i3Tech #40 went out with No) | 2026-12-02 |
| SmartApply questions/1 asks contact data (Phone, State, City, Postal code) as screener questions; the bot leaves them empty | B | Bot ≥ 1b1adac maps them to the profile; still check them after Autofill (Pennant #43). Review page: Submit can sit in the main DOM (not an iframe); "Preparing review" shows 5–40 s first (after a resume change ~25–40 s; wait in a loop, Siemens #20) | 2026-12-02 |
| Country picker: the bot chose "United States Minor Outlying Islands" (first option starting with "United States"), so State / City / Address / ZIP went out empty (Siemens #20) | B | Pick the exact "United States" / "United States of America" option; State / City / Address / ZIP then become required → fill from the bot profile. Picker options are missing from the snapshot → click the `[role=option]` with the exact text by script | 2026-12-02 |
| "Have you previously worked at <company> (or its affiliates / subsidiaries)?" answered **Yes** by the bot → a required "dates of employment" box opened (Siemens #20) | B | Standard answer is **No**; check it before Continue (bot fix 2026-12-02) | 2026-12-02 |
| Review page: "Edit resume" / "Edit answers" sit inside an `about:srcdoc` iframe; the stored resume can be another row's tailored file | A | Click them inside that iframe; upload the row's own PDF if the stored file isn't it | 2026-12-02 |

## Notes
- Keep Indeed volume low and slow — rapid activity triggers anti-automation.

## 2026-11-29 (Fortuna #32)
- Hosted row paused on **viewjob** "No Next/Submit button detected": "Apply with Indeed" is a React Native Web `<a href="https://smartapply.indeed.com/...">`
  (no button role) → open its href; the form lives only on smartapply.
- SmartApply text: native value setter + InputEvent; radios `.click()` by id (`single-select-question-*`). Self-ID dropdowns are
  role=dialog lists (ethnicity multi-select) — click the innermost option text.
- `/form/post-apply` may show only the "Employers can find you" card → confirm-check false. Don't reload viewjob right after
  (Cloudflare check). Confirm via the viewjob "Applied" badge (reload later, not right after submit), Outlook receipt, or My Jobs → Applied before Mark applied (#32 badge showed ~1 h later; no receipt mail).
- Lakarya #34: post-apply text "Your application has been submitted!" — confirm-check.js matches it since 11-29 (regex
  `application (was |has been )?(received|submitted|sent)`). `form-summary.js` reports captcha:true on SmartApply because of the
  invisible reCAPTCHA Enterprise badge — not a real challenge. Review page has an optional SMS consent box → profile's SMS value.

## SimplyHired "Quick Apply" = hosted Indeed Apply (2026-11-29, NewEdge #83)
- simplyhired.com listings: "Quick Apply" `<a href=/out?r=…>`; the r= token changes per render — never reuse a stored
  /out URL (direct navigation lands on the SimplyHired home page). Click the live link on the freshly loaded listing.
- Signed out → in-page modal "Create account or sign in before applying… partnering with Indeed" → "Sign In or Sign Up"
  passes through silently on Avash's Indeed session (no password / code) → Quick Apply again → smartapply.indeed.com
  `applybyapplyablejobid` → /form/review-module. Then hosted-Indeed rules (submit allowed).
- **Wrong-job trap:** SimplyHired listings show similar jobs from other employers with near-identical titles; never
  click those (bot bug 2026-11-29, fixed by the leave-job-page guard). Check the employer name in the tab title.
- SmartApply may open straight at Review with an OLD stored resume → "Edit resume" → resume-selection → "Resume
  options" → "Upload a different file" (upload_file works) → Continue. Review contents sit in a same-origin iframe.

## 2026-12-01 (#57, #62)
- The stored resume on Review can carry the **same file name** as the row's tailored file ("Uploaded 2 days ago"): the
  name proves nothing, check the upload age. Replace: "Edit resume" → `/form/resume-selection-module/resume-selection`
  → "Use a different resume" → the dialog button "Upload a resume PDF, DOC and DOCX up to 5 MB." takes `upload_file` →
  "Uploaded just now" → Continue.
- Modal "Save application progress before you exit" → Close keeps the form.
- Read every free-text answer on the questions page before Continue: the bot put unrelated resume text into "What drew
  you to <company>…" (bot backlog, safety).
- A SimplyHired row can hand over to **ADP Workforce Now** (`workforcenow.adp.com/mascsr/…/recruitment.html`,
  `source=IN`) instead of hosted Indeed Apply. The bot's "A CAPTCHA is on the page" there is the invisible reCAPTCHA of
  the guest step "Tell us about yourself", not a challenge → site-other `hosts.md`, ADP WFN section.

## Cloudflare "Additional Verification Required" (2026-11-29)
- Indeed viewjob showed Cloudflare "Just a moment… / Additional Verification Required" after ~6 Indeed opens in an hour;
  it cleared once by itself, then came back on the next viewjob a few minutes later. = rate-limit signal: hold all
  remaining Indeed rows (Mark skipped "On hold - Indeed Cloudflare block"), never bypass, retry hours later.
- Indeed EXTERNAL → /thirdpartysignin?jk=… opens the employer page in a NEW tab; close the Indeed stub tab.
- Accelerate Cloud Solutions (acceleratecloudsolutions.com/job-descriptions/*) = email-only applications → user.
- Lewis #36 (2026-11-30), after the user passed Cloudflare: structured-data-intro (**Review details**) → structured-data-review
  (**Continue**) → review-module (**Submit is inside an iframe**; take_snapshot misses it) → post-apply shows only "Let your
  next job find you" (confirm-check false) → confirm on `myjobs.indeed.com/applied` ("Applied today") before Mark applied.
- Cloudflare **recurs** on the next Indeed row (#37, after releasing 11 held rows) → hold every remaining Indeed row again,
  leave the tab for the user; no Start on Indeed-only queues until it is passed.
- 2026-12-01: the block page showed on the **first** Indeed row of a session (#54) → every Indeed row held at once
  (#54–#57, #150). `form-summary.js` reports it as `captcha: true, captchaKind: "block-page"`.
- Row link `indeed.com/job/<slug>` with an "Apply with Indeed" anchor
  (`a[href*="smartapply.indeed.com/beta/indeedapply/applybyapplyablejobid"]`): the bot pauses "not Indeed Apply" /
  "No Next/Submit button detected" (#150, bot backlog). It is hosted Indeed Apply → open that href (2026-11-29 section).

## 2026-12-02 / 12-03 (Pennant #43, ETC Solutions #6, Coleson #39, IES Abroad #38)
- Beta review-module can show only "Submit your application" (no resume / answers text). City may come pre-filled
  from older Indeed answers and differ from the profile → check it on the contact step.
- questions-module edit page: `fill_form` may not save a textarea (3rd of 3) → click + Ctrl+A + `type_text` + Update.
  Review answers live in the `about:srcdoc` preview iframe → snapshot to a file + grep.
- External: the bot can stop on viewjob ("no file attached") instead of following Apply on company site (bot backlog).
  A bare `/thirdpartysignin?jk=<id>` = **Not Found** → open the full "Apply on company site" href (with `&from=`, `&vjtk=`).
- isolved / Refer.io screeners: required Yes/No "opt-in to email notifications about new jobs" → **No**; required
  "Today's Date" and "Type Your Full Name" are left empty by the bot → today's date + the profile's full name.
- Indeed can hand out a new link for a job already in the sheet (same-job check misses) and the row company can be the
  placeholder "Company" → at queue review, check title + real employer against the run logs / Outlook.
