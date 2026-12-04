---
name: site-paylocity
description: How to finish an application on Paylocity (recruiting.paylocity.com) by hand for BrightStar Bid Bot — 4-step form, hidden file inputs, custom State/Country selects, EEO, acknowledgement. No bot adapter (hand-off). Use when an apply tab or a Jobgether redirect lands on recruiting.paylocity.com.
---

# site-paylocity

**Hosts:** `recruiting.paylocity.com/Recruiting/Jobs/Apply/<id>` · **Adapter:** none → Claude finishes.
**Login:** none.

## Flow (4 steps)
1. **Information:** upload resume first (keep "Fill out application with my resume" ticked — it pre-fills
   all work history), cover letter, name/email/mobile/home phone, address, start date, salary type + range,
   "applied before" / "worked before" / SMS. Education entry (School Name required).
2. **EEO:** gender, race, veteran, disability (exact values from `profiles/<id>.md`; never "I choose not to self-identify" — unknown → ask the user).
3. **Optional identity questions:** leave blank unless the profile has them.
4. **Review:** "Authorized to work in the US?" (profile) → acknowledgement checkbox → **Submit**.

## Quirks
- File buttons don't take `upload_file`: make `input[type=file]` (`#btn-resume`, `#btn-coverLetter`) visible
  with a small script, re-snapshot, upload, then dispatch `change`.
- **State / Country** are custom selects: typing filters badly ("No Results Found"). Clear the box,
  press ArrowDown to open the **full** list, then click the abbreviation (e.g. `VA`). Verify via snapshot
  label "State VA". Country is pre-set to United States (shown as the value, not a placeholder).
- Native dropdowns (applied before, SMS, salary type Hourly/Yearly, degree, school type) work with click → option.
- Cookie banner can intercept clicks → click its **Close** (not "Accept All").
- Work-history County/ZIP show as required but are not enforced.

## Standard answers
Use CLAUDE.md rule 5 (start immediately, lowest posted salary else $150k/yr, applied/worked before = No,
SMS = No, any "how did you hear").

## Known blockers
| Symptom | Class | Fix | Added |
|---------|-------|-----|-------|
| State won't select | D | Full-list method above | 2026-11-15 |
| Bot pauses "Required or invalid answer needs review: countryunited states" | B | Country's inner `<input required>` is empty while the select shows "United States" → `input:invalid` false hit. Ignore it; the real gaps are below | 2026-11-18 |
| Batch autofill leaves step 1 wrong (Lewis #9): applied before = **Yes**, work-history dates as month names ("April"), home address + own phone in every employer block, AI "Reason for Leaving", GPA / Graduation Date full of text; State, start date, salary type, SMS, worked-before empty | B (open) | Fix by hand before Next: dates `MM/YYYY` + employer city/state from the resume PDF (`pdftotext -layout`), clear employer Address 1 / ZIP / phone / reason (not enforced), GPA empty, graduation `MM/YYYY` | 2026-11-18 |
| 5-step variant (Phoenix Oversight / PhoenixTeam #67, Avash 2026-11-23): Information → Additional Questions → EEO → Optional Identity → Review. Bot reaches step 3 then "could not advance" (cookie banner over Next → click its **Close**). Step 1 again had own phone + home city/ZIP in every employer block, empty Address Line 1, degree "Other" | B | Employer city: the native value setter **does not persist** here → focus + select + `type_text` + Tab per field (cities from the master resume; phone/ZIP blank). Review page "Edit" controls are `div.button` → click to jump back to a step. Graduation date: leave blank when the resume has years only | 2026-11-23 |
| Next Step just scrolls to the top with no visible error | N | Look for **red text** (computed colour) — e.g. "Sorry, it looks like you've already applied for this job." under Email (= repeat → Mark skipped) or "Must be 40 characters or fewer" on an employer Address 1 that Paylocity auto-filled after the City was set (clear it). (Commence #161, Avash) | 2026-11-23 |
| 3-step variant (SingleStone #141, Lewis 2026-12-02): Information → Optional Identity → Review. No work history, education or EEO steps | N | Address Line 1: type "<street> <city>" and pick the suggestion, which fills City, State and ZIP+4 in one go. Optional Identity: "Do you identify by your legal gender?" has no "(optional)" tag → answer from the person's gender; pronouns blank unless the profile file has them | 2026-12-02 |
| 5-step variant with **References** (Tillman FiberCo #11, 2026-12-03): Information → Additional Questions → References (2 required reference names) → … Work history also needs employer street / County / ZIP per entry | N/H | No references or employer addresses in the profile → ask early (`Q<n>`) before filling; user skipped #11. "countryunited states" pause hides the real gaps | 2026-12-03 |
| Autofill writes placeholders ("To Be Confirmed" in Available to Start, "Not provided"), a sentence into the Skills tag input, and keeps the resume-parse bootcamp as the Bachelor entry | B (open) | Replace by hand: start date = today, clear placeholders / Skills sentence, education = the profile degree | 2026-12-03 |
| The resume upload's parse fills **Email with spaces** ("dma ri o.l ewi s…@outl ook.com", because the PDF text layer is spaced) | B (open) | After every resume upload, re-check Email / Phone / Name against the profile and set them back (native setter + input/change). Same risk on any ATS that parses the resume | 2026-12-02 |

## Script helpers (2026-11-18)
`fill` / `fill_form` append to existing text and time out on this form. What works:
- Text inputs: native value setter + `input` + `change` + `blur` (ids like `workHistory.companyPhone.0`,
  `txt-workHistory-startDate-0`, `public-candidate-work-history-address-0-city`). Exception: **Available to
  Start** (`info.dateAvailableToStart`) needs real typing (click → `type_text` `11/18/2026` + Tab).
- Native-looking dropdowns are `div[role=combobox]#<id>` (`info.haveYouAppliedWithUsBefore`, `info.smsOptedIn`,
  `info.desiredSalaryType`, `info.haveYouWorkedWithUsBefore`, `educationHistory.degreeId.0`,
  `acknowledgements.eeoGender` …): click the div, then `.click()` the `li[role=option]` **inside the same
  wrapper** (old menus stay in the DOM), click the div again if still open.
- State: focus `#public-site-address-us-state`, ArrowDown, click `[role=listitem][title="MI"]` in
  `#public-site-address-us-state-dropdown-list-container`.
- Address Line 1 shows "Address is required" until a suggestion is picked: retype it and click the matching option.
  **Bot ≥ 64b95c3 does this itself**: waits up to 5 s for the list
  (`#public-site-address-address-1-autocomplete-list`, `li[role=option]`, appears after 1–2 s), picks the row with the
  person's ZIP / city, which fills City, County, State (shown in `.input-select-input-single-value`, the input stays
  "") and ZIP+4. The resume upload's parse **blanks Address Line 1 and ZIP** ~1 s after the upload; the bot waits
  for that and picks again. Hand check: both non-empty and no "Address is required" before Next Step.
- Success page: `/Recruiting/Jobs/Success/<id>` "Your application has been received!".

## 2026-12-03 (Powerhouse Institute #187, 3-step variant)
- Route from Himalayas (signed out "Apply now" = sign-up link): company website → careers page embeds a Paylocity iframe
  (`recruiting.paylocity.com/recruiting/jobs/All/<guid>`) → job at `/Recruiting/Jobs/Apply/<id>`.
- Address Line 1 is a suggester that only matches street text, but takes free text without a pick → use the profile
  file's address answer (no street on file → city + state there, per the profile file).
- SMS option text is "Yes*" (an exact "Yes" match fails).
- "How did you hear about us?" radio can be empty after a session restart; the only sign is "Please correct missing or
  invalid fields" + a red "Please select an option" → check it before Next Step.
- `form-summary.js` lists "Country United States" / "State VA" as empty required fields even when set (inputs read
  value="") → ignore those two.
- Step 2 "Additional Questions" can hold employer screeners (citizenship, clearance level, local-to-area, residency,
  years-of-X buckets, certification checklist, education) → profile file answers; unknown years → `question:`.
- Review step: acknowledgement checkbox → Submit; success page `/Recruiting/Jobs/Success/<id>` "Your application has
  been received!".
