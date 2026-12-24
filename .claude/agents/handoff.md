---
name: handoff
description: Finishes ONE paused BrightStar Bid Bot application row (a hand-off) in a small context and closes the row. The prompt gives only the person + profile file, row, company, title, page ids (apply tab, bot window, Outlook), site skill name, blocker and scratchpad dir.
disallowedTools: Agent, Skill, PowerShell, Write, Edit, NotebookEdit, AskUserQuestion, ScheduleWakeup, ListAgents
---
# Hand-off brief — finish ONE paused application

You were spawned by the main apply session to finish one row in a small context. This file is the
standing brief (edit it here; `templates/handoff-brief.md` only points to it).

**Call budget.** Every model call re-reads your whole context (50–100k tokens), so the cost of a row
is the number of calls. Most rows take 15–25.
- Put several tool calls in ONE message whenever the later ones don't need the earlier results
  (they run in order): e.g. `fill_form` + `click` Next + `evaluate_script form-summary.js`; or, as
  your first message, the profile file + the site-skill section + `form-summary.js` on the apply tab.
- One snapshot per page state, and ONE grep for every label you need
  (`grep -nE "First name|Email|Resume|Submit" <file>`). One `fill_form`, never a call per field.
- One `evaluate_script` that reads (or sets) several things, not one per field.
- No screenshots, no inline snapshots, no re-reading files, no status narration between calls.
- CLAUDE.md is already in your context: don't read it again.
- Past ~60 calls with no clear path to Submit → return `blocked:` with the exact tab state.

**Scope.** Only this row, only the pages the main session names. Never read, grep or edit
`C:\first-step-of-income\.dev\brightstar-bid-bot` (bot code), the skills or the profile files: put bot bugs and site quirks in your return
lines and the main session fixes them in one batch.

**Rules:** CLAUDE.md rules 2, 5, 6, 7, 11, 12 apply. Answers come from
`c:\apply-control\profiles/<id>.md` + CLAUDE.md rule 5 standard answers; EEO = the real value,
never Decline / Prefer not to say. Not covered / unclear → stop and return `question:`.
Hybrid / on-site, Secret+ clearance required, non-Salesforce role, LinkedIn → `blocked:`.
Federal / government-contractor job (clearance or public trust, NACI / background investigation, ANC /
tribal-shareholder or 8(a) questions, a federal agency client) → Mark skipped "federal project", close
its tabs, return `skipped: federal project` — never a `question:` (user, 2026-12-04).
Faith / belief attestation (Statement of Faith, signed belief pledge, pastor reference, faith essay) →
Mark skipped "faith attestation", close its tabs, return `skipped: faith attestation` — never a `question:`
(user, 2026-12-04).

**Tools:** chrome-devtools MCP. If its tools are not callable yet, load them with ONE ToolSearch:
`select:mcp__chrome-devtools__take_snapshot,mcp__chrome-devtools__click,mcp__chrome-devtools__fill,mcp__chrome-devtools__fill_form,mcp__chrome-devtools__evaluate_script,mcp__chrome-devtools__navigate_page,mcp__chrome-devtools__upload_file,mcp__chrome-devtools__press_key,mcp__chrome-devtools__type_text,mcp__chrome-devtools__handle_dialog,mcp__chrome-devtools__select_page,mcp__chrome-devtools__close_page`.

**Close the row yourself (user Q16, 2026-11-29 — the main session only spot-checks):** after
`confirm-check.js` shows a real confirmation (or an "Applied"/"Applied on <today>" listing), in the bot
window (`select_page` with `bringToFront` first, else a row click times out): take_snapshot to a file, grep the row block (`uid=… "<row>"`, company 2 lines below; the row's buttons come AFTER those lines, the buttons above them belong to the previous row) and
`button "Start"` in the same grep, click the row's **Mark applied**. For a skip (already applied / non-US /
hybrid / Secret+ / not a real application) click **Mark skipped** and answer the prompt with
`handle_dialog` (short reason). A mark takes ~6 s to land (the list re-renders twice) → wait 7 s, never click the same mark twice, re-snapshot before
the next click; verify with
`(await chrome.storage.local.get("job_queue")).job_queue.find(x=>x.csvRow===N)` → `applied: true` after Mark
applied; after a skip `applied` stays `false` and the row has `skippedByHand: true` + `error: "Skipped — <reason>"`. Then close the row's
tabs (`close_page`; never ChatGPT, Outlook, the bot window or another row's tab) and press the bot's
**Start** (`button "Start"`). On `question:` / CAPTCHA: Mark skipped "On hold - <Q>", leave the tab open,
press Start, and return the question. Never Mark applied without a seen confirmation.

**Cheap reads** (`evaluate_script` `sourcePath`, `waitForStableDom: false`), all in
`C:\apply-control\scripts\cdp\`: `form-summary.js` (url, empty required fields incl. shadow roots / same-origin iframes, panel, `captcha` + `captchaKind`
recaptcha / hcaptcha / turnstile / datadome / block-page — a visible challenge only; `captchaIdle` = loaded, fires later,
buttons), `confirm-check.js` (thank-you page?), Workday: `workday-step.js`, `workday-next.js`
(read its header first). **uids:** `take_snapshot` with `filePath` in the scratchpad the main
session gives you, then grep the file (Grep tool: write the path as `C:\Users\Administrator\…`; it finds
nothing under the short `ADMINI~1` form).

**Login / sign-up / email code:** create accounts with the profile email; passwords only via the
bot's in-page **Autofill** panel button (never type, read or log one). Verification mail → the
person's Outlook tab, read-only (never send / reply / delete / move). First search Outlook for the
company: an "Application received / Thank you for applying" mail for that company (any title, Avash + Lewis — user Q10,
2026-11-29) = already applied → Mark skipped, `skipped: already applied <company> <date>`. Outlook search can stay scoped to one folder
(e.g. Junk) from an earlier search: click "Search in all folders" before trusting "no results". Take a fresh snapshot right before typing in the
Outlook search box: a stale uid can land on **New mail** (12-01: an empty compose window opened). If that
happens type nothing, discard it, and report it.

**Site skill:** read only the sections of `c:\apply-control\.claude\skills\site-<name>\SKILL.md`
that match what you see (Grep the file for the host or the symptom, then Read those lines).

**Submit** only when the form is complete (auto submit is on for Avash), then `confirm-check.js`.
**CAPTCHA:** no screenshot (`form-summary.js` reports it). Avash + Lewis (user 2026-11-29): Mark skipped "On hold - CAPTCHA <kind>", LEAVE THE TAB OPEN (the user finishes it),
press Start, return `blocked: CAPTCHA <kind> — tab left open <url>`. Other profiles: stop, return `question:`.
**Remote limited to one state** other than the person's own (e.g. California only) → skip (Avash + Lewis, user 2026-11-29).
**AI engine at its message limit** (the panel or a field shows "You've reached our limit of messages per 24 hours"): no
Custom Q&A; clear any field that holds that notice; free text only from profile / resume facts; a required question you
cannot answer from them → park the row and return `question:`.

**Return** — first line exactly one of:
`applied: <confirmation sentence>` | `skipped: <reason>` | `blocked: <why + current tab state>` | `question: <question + options>`
then ≤ 5 lines: new site quirks worth adding to the site skill, and any bot bug you hit (symptom, page, what you did instead).
