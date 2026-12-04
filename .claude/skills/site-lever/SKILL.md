---
name: site-lever
description: How to apply on Lever (jobs.lever.co, *.lever.co) with BrightStar Bid Bot — single-page form, resume parse, custom cards, bot submits in Generate + Apply. Use when an apply tab is on lever.co or a Lever row pauses.
---

# site-lever

**Hosts:** `*.lever.co` · **Adapter:** `lever` (stepBudget 14)
**Batch (Generate + Apply):** bot fills and **submits**. **Login:** none.

## Flow
1. Job → **Apply for this job** → one-page form.
2. Resume upload first (Lever parses it and may overwrite name/email — re-check), then fill;
   "Additional information" can take a short note.
3. Custom cards + EEO → Submit (hCaptcha may appear → H).
4. Confirmation: "Application submitted!". If Claude submitted: **Mark applied ✓** → Start.

## Known blockers
| Symptom | Class | Fix | Added |
|---------|-------|-----|-------|
| hCaptcha on Submit | H | User solves | 2026-11-13 |
| Disability answer opens CC-305 with required **Name + Date** (Trilogy Federal #7, via Indeed same tab) | A | Fill the profile name + today's date. The panel can be absent on a Lever tab reached from Indeed, or bound to the previous row → check its title before Autofill | 2026-12-03 |
| Bot autofill put the phone into the phone-carrier field and a sentence into a "years certified" field; Gender left blank with Decline offered | B (open) | Check every custom card before Submit; phone type / carrier and years not in the profile → `Q<n>`; Gender = profile value, never Decline | 2026-12-03 |
