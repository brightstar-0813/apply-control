---
name: blocker-fix
description: Diagnose and fix anything that stops an application during a BrightStar Bid Bot session — batch paused on a row, unanswered required fields, upload failures, wizard steps the bot can't advance, sites without an adapter, bot errors, login/CAPTCHA walls — finish the application, then make it not recur (Q&A bank, bot code change with tests + reload, or a site-* skill update / new site skill) and log it. Use whenever the bot pauses, a row errors, an apply tab is stuck, or a site has no skill yet.
---

# blocker-fix

Goal: get this application through **and** make the next one not need help.

## 1. Classify (snapshot + console + status first)

Gather: apply-tab `take_snapshot`, `list_console_messages` (error/warn) on that tab, bot
`#status`, the row's error text. Then:

| Class | Examples | Who fixes |
|-------|----------|-----------|
| **H — human only** | CAPTCHA, MFA/OTP not in reach, login wall, ID verification, payment, legal attestations | **Default (user 2026-11-16): don't wait** (the user is often away from Slack). **CAPTCHA / Cloudflare / bot check → defer:** fill everything else, **Mark skipped** "CAPTCHA — waiting for you", add the row to the run log's **CAPTCHA queue**, close the tab, Start; when the user is next active, post the queue in Slack and do those rows together (Claude refills, user solves, Mark applied after the confirmation). Other human-only data (references, emergency contact) → skip with a short reason. Only stop and ask when it's critical (account locked, payment, anything that could harm the person) |
| **W — account wall** | Employer ATS needs sign-up / sign-in | Slack question → Claude creates with Chrome-suggested password, or user does it (`slack-chat` → Account walls) |
| **A — answer** | Required question unanswered, no matching dropdown option | Claude from profile / Q&A bank; unknown → ask once (Slack `Q<n>`, `slack-chat`), then save to the Q&A bank |
| **D — DOM/flow** | Field not filled, Next not found, upload missing, wizard loop, step budget hit | Claude finishes by hand now; fix bot code if it repeats |
| **N — no adapter** | Batch paused on Builtin / Himalayas / Jobright / employer page by design (never LinkedIn) | Claude finishes per site skill → Mark applied → Start |
| **P — policy** | Stopped before Submit by design (external Indeed, submit off) | Follow the profile submit setting; never change policy code |
| **J — job state** | Closed/expired, already applied, redirect elsewhere | Skip / let the second attempt exhaust it; log |
| **B — bot error** | SW exception, AI JSON not harvested, download / sheet failure | Save JSON / Retry errors / reload; fix code if it repeats |
| **E — empty JD** | Row error "Empty job description in CSV" | Since bot 2da3ede the batch reads the JD from the job link itself (background tab, never LinkedIn) and builds/applies **automatically, no review** (user 2026-11-16). Old error rows → row **Retry**. If it still errors ("job link had no readable description") → open the link, check location/closed, Mark skipped with a short reason |

## 2. Unblock now

- **A**: answer in the Autofill panel or the field. Truthful values only (CLAUDE.md rule 5). If
  the user gave the answer, add it to the Q&A bank (`#qaOpenEditorBtn`; Learn mode also captures
  typed answers).
- **D / N**: finish by hand — `fill`, `click`, `upload_file` with the row's PDFs from
  `%USERPROFILE%\Downloads\<output folder>\[N] - [Company] - [Title]\`. Submit only if the profile
  allows; confirm the thank-you page; row **Mark applied ✓**; `#batchStart`.
- **H**: tell the user; poll lightly; resume when they say done.

## 3. Fix for next time

Pick the cheapest durable fix:

1. **Q&A bank** — a recurring question with a fixed truthful answer.
2. **Site skill** — `.claude/skills/site-<name>/SKILL.md`: add a **Known blockers** row
   (symptom · class · fix · date) or refine **Flow**. Long detail → that skill's `references/`.
3. **New site** — host with no skill: copy `templates/site-skill/` → `.claude/skills/site-<name>/`,
   fill it from what you just did, add the host to the routing table in `site-other`, tell the user.
4. **Cross-site lesson** → `bot-operate` / `apply-run`, not a site skill.
5. **Bot code** — repeatable D/B, or a site worth an adapter. **Batch it** (2026-11-29: 12 per-bug
   bot-fix subagents cost 68M tokens in one session): fix at once only when (a) it is a safety bug
   (wrong answer filled, wrong submit), (b) the batch can't continue, or (c) ≥ 3 queued rows will hit
   the same blocker. Everything else → one line in the run log's **Fix backlog**, then ONE bot-fix
   subagent for the whole backlog at session end or in a long build stretch: brief it with the
   backlog lines + the files to touch, one `npm run check && npm test`, one commit, one reload.
   - Follow `C:\first-step-of-income\.dev\brightstar-bid-bot\.cursor\skills\brightstar-auto-apply\SKILL.md` (layers,
     invariants). Host quirks + submit policy → `ats/adapters.js` (+ `manifest.json` matches);
     DOM → `content/autofill.js`; batch apply rules → `batch-apply-policy.js`; Workday →
     `content/workday-engine.js`. Never loosen submit policy just to get past a blocker.
   - Put logic in a pure module where possible and add `tests/*.test.js`.
   - Files are CRLF; patch with exact-match edits (Edit tool or a Node script that asserts each
     match count is 1 and keeps line endings). Check `git diff --stat` stays small.
   - `npm run check && npm test` in `C:\first-step-of-income\.dev\brightstar-bid-bot` (the dev clone; `npm install` once: `check` runs ESLint
     after `node --check` on every file). Baseline is all green: any failure is yours. Changing a helper
     that also lives in `content/autofill.js`? Change both copies; `tests/content-module-parity.test.js` checks them.
   - Commit + push `develop` there, then copy it into the platform's bundled bot:
     `py -3.12 -m fsoi bidbot-sync --ref develop` in `C:\first-step-of-income` (must say
     "privacy scan: clean"; commit + push the platform). Chrome loads the bundled copy.
   - Reload in **each enabled profile** (`browser-connect` → Reload), re-bind, check console,
     retry the row.
   - Commit + push per CLAUDE.md rule 9 (non-critical: yourself once checks pass, bot `develop`;
     critical / behaviour-changing → `Q<n>` first); list changed files in the run log.

## 4. Log

Run log row: `| row | company | site | result | blocker (class) | fix |`, plus one
"Skill/code changes" bullet per edited file.
