---
name: site-himalayas
description: How to handle Himalayas (himalayas.app) remote jobs with BrightStar Bid Bot — job board with no adapter; in Generate + Apply the bot opens the listing and pauses, Claude clicks through to the employer application and finishes. Use when a row or tab is on himalayas.app, the queue filter is Himalayas, or the batch paused on a Himalayas row.
---

# site-himalayas

**Hosts:** `himalayas.app` · **Adapter:** none (filter `#filterHimalayas`)
**Batch (Generate + Apply):** bot opens the listing and pauses → Claude finishes. **Login:** usually none.

## Flow
1. Paused row → job tab. Check the **Location requirements** box first: "United States only" is OK;
   LATAM, ARG or India listings → skip at queue review.
2. **Apply now** (a button, not a link) → modal "Don't let your application get lost…" → **I'm ready to apply**
   (an `<a href="https://himalayas.app/apply/<id>">`; never "Generate cover letter with AI") → the employer ATS opens in a new tab.
3. Continue with the target host's skill (or `site-other`). Use the row folder's files
   (`Downloads/<out>/<N>_…/Chapagain_Resume.pdf`, `…Cover Letter.pdf`).
4. **Mark applied ✓** → Start.

## Known blockers
| Symptom | Class | Fix | Added |
|---------|-------|-----|-------|
| **Apply now is now a link to `himalayas.app/signup/talent?redirect=…showModal=true`** (signed out; no modal, `?showModal=true` doesn't help). Himalayas sign-up = aggregator account, not employer ATS → rule 6 exception doesn't cover it | H | Find the role on the employer's own careers page (e.g. Veradigm → `veradigm.wd12.myworkdayjobs.com/VR?q=CPQ`). Employer page only links LinkedIn (Sodali & Co) → can't apply; ask the user about a Himalayas account | 2026-11-18 |
| Bot status "Reached Submit (Save). Stopped so you can review" on the listing | D (classifier) | **Fixed in bot 8c04668 (2026-11-16)**: bookmark labels are never Submit; status now reads "Reached Submit (Apply now)" — still a hand-off, click through as above | 2026-11-16 |
| Bot status "Reached Submit (Your profile is complete! 3 months ago)" — a header notification item read as Submit | D (classifier) | **Fixed in bot 3a1eeb8 (2026-12-01)**: time-ago / notification / menu items are never Submit. Older build: close the dropdown, click Apply now through | 2026-12-01 |
| Bot wandered to `himalayas.app/plus/job-application-tracker` ("Reached Submit (… Applied)", a tracker card read as Submit) | D (classifier) | Go back to the row's job link and click through by hand | 2026-11-15 |
| **I'm ready to apply** opened no tab (or opened one late, so there were two) | expected | Navigate the listing tab to the `himalayas.app/apply/<id>` href; close any duplicate tab | 2026-11-15 |
| A hand-finished form left open (waiting on the user) was closed when the bot started the next row | expected | Finish or submit a row before Start; otherwise re-open it later from the `himalayas.app/apply/<id>` link | 2026-11-15 |
| In-page panel shows a stale job title on the employer form | D | Don't trust the panel's Autofill for uploads; fill by hand with the row folder's files | 2026-11-15 |
| Row built and paused on "Reached Submit (Apply now)" after 3 apply attempts, but the person had applied to that employer months ago (SNHU #139: applied 8/22, rejected 8/25; ATS `snhu.wd503.myworkdayjobs.com/External_Career_Site`). The earlier application is not a row of the current queue, so the bot's same-company pre-check cannot see it | expected | Before Apply now: search the person's Outlook for the company ("Search in all folders"). A "Thank you for applying" / rejection mail = already applied → Mark skipped "already applied <company> <date>", fill nothing | 2026-12-01 |
| Signed out (Lewis): Apply now = sign-up link | H | Employer careers page worked twice on 2026-11-19: Bluprintx → `bluprintx.com/careers` → Teamtailor `/jobs/<id>/applications/new` (dismiss the modal cookie `<dialog>` by script first, it swallows typing); Veradigm → Workday search `VR?q=<title>` | 2026-11-19 |

## 2026-11-29 (M9 Solutions #3)
- "Apply now" (scripted) opens a modal; its "I'm ready to apply" link is `himalayas.app/apply/<id>` → open it in the
  same tab → redirects to the employer ATS (here job-boards.greenhouse.io/m9solutions).
- The bot's status "Uploaded … Reached Submit (Apply now)" refers to the Himalayas page — the employer form was **empty**;
  fill it all (panel Autofill first).
- Outlook search: `?q=` in the URL does not search — type in "Search for email, meetings, files and more." + Enter.
- **Eligibility first, from the listing's innerText** (before Apply now): "Location requirements" / "<Country> only",
  ₱ salary or a slug ending `-dayshift-remote` = Philippines-only (D2B #12). A server-side `fetch()` of the listing
  does NOT contain the location (client-rendered) — read the open tab instead.

## 2026-11-30 (Lewis)
- Read "Location requirements" **and** "How to apply" before Apply now. Portugal-only (LUZA #152), Philippines-only (D2B #14) → skip.
- Apply only via a Himalayas talent account or by email (agency Dfbooking #57) → skip at once (no employer ATS).
- Employer hops seen: Paylocity via the employer careers page (SingleStone → `singlestoneconsulting.com/careers` → `recruiting.paylocity.com/Recruiting/Jobs/Apply/<id>`, 2026-12-02), Manatal `*.careers-page.com`, Zoho Recruit custom domains (image CAPTCHA), ADP WFN widget (site-other hosts.md).

## Signed-out "Apply now" — employer route (bot ≥ ce975a3, 2026-12-03)
When signed out, "Apply now" is only a Himalayas sign-up link. The bot follows the employer's own route instead: company page → employer website → careers / ATS link → the posting whose title matches (score ≥ 0.75, a tie = ambiguous). It allows 4 hops, never LinkedIn, and then the normal adapter / hand-off flow takes over. If a step fails, the row pauses as `pauseKind: himalayas_route` with the failed step named ("no employer website link", "no careers / jobs link", "no posting matching '<title>'", "several postings match", "more than 4 hops", "leads to LinkedIn"). Finish that step by hand (the Powerhouse #187 route in `site-paylocity`). An apply tab opened before the reload has no `list_page_links` → reload it first. The route doesn't run in assist mode, doesn't press link-less buttons, and doesn't search careers pages or page through them.
