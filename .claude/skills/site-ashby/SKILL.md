---
name: site-ashby
description: How to apply on Ashby (jobs.ashbyhq.com, *.ashbyhq.com) with BrightStar Bid Bot — single-page React form, yes/no button questions, resume autofill, bot submits in Generate + Apply. Use when an apply tab is on ashbyhq.com or an Ashby row pauses.
---

# site-ashby

**Hosts:** `*.ashbyhq.com` · **Adapter:** `ashby` (stepBudget 14)
**Batch (Generate + Apply):** bot fills and **submits**. **Login:** none.

## Flow
1. Job → **Application** tab → form.
2. Optional "Autofill from resume" — upload, then verify; panel fills the rest.
3. Yes/No questions are buttons, not radios — click by label.
4. Submit → "Thanks for applying". If Claude submitted: **Mark applied ✓** → Start.

## Known blockers
| Symptom | Class | Fix | Added |
|---------|-------|-----|-------|
| Yes/No buttons not set | D | Click by accessible name; fix in `content/autofill.js` if repeatable | 2026-11-13 |
| Bot misses the success screen (Fundingo #131) | D | Done = "Your application was successfully submitted" in the tab → Mark applied | 2026-11-30 |
| Autofill sets every Yes/No to **No** (Openly #145) | D | Check each Yes/No against the profile before Submit | 2026-11-30 |
| Textarea `fill` not saved | D | Click it, Ctrl+A, `type_text` | 2026-11-30 |
| Bot leaves "Have you previously worked for <company list>?" Yes/No and the EEO radio groups blank, then reports the validation error as "success screen not detected" (Delinea #62) | D (bot, open) | Answer No / the profile's EEO values by hand; read the red validation text before trusting the bot's status | 2026-12-01 |
| Submit raises **reCAPTCHA Enterprise** challenge (Delinea #62) | H | CAPTCHA → `Q<n>`, leave the tab, park the row | 2026-12-01 |
| Red banner **"Your form needs corrections"** after Submit (TELUS Digital #60, Delinea #62) | D (bot, open) | Not submitted, whatever the bot status says. Fill what the banner lists, Submit once, then look for "successfully submitted" | 2026-12-01 |
| Autofill leaves the Yes/No button groups, the Location combobox, the privacy checkbox and the demographic checkboxes empty (Foley #3, #60) | D (bot, open) | Before Submit: every Yes/No group has one `aria-pressed="true"` button (a uid click can miss → re-check); Location: click, type the city, wait ~2 s, Enter; tick privacy; demographics from the profile file | 2026-12-01 |
| SMS-consent radio ignores a uid click (#60) | D | DOM click on `input[name=communicationConsent]` with the standard answer (CLAUDE.md rule 5) | 2026-12-01 |
| Hidden reCAPTCHA bframe / badge on the form | — | Not a challenge (`form-summary.js` → `captcha: false`); only a visible challenge goes to the user | 2026-12-01 |
| Race / ethnicity list has neither the profile's value nor a self-describe field (#60) | A | No good-fit option → the profile file's fallback; none recorded → `question:` (rule 5), not a pick by judgment | 2026-12-01 |
