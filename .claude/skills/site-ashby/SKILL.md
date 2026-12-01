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
