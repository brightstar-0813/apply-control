---
name: bot-operate
description: Map of the BrightStar Bid Bot UI (popup / app window, Batch mode, queue, filters, Allow auto submit, row Mark applied, settings, in-page Autofill panel) with element ids, what each control does, which settings are per Chrome profile, and how to read bot state safely. Use whenever Claude needs to click, read or reason about the bot's controls — loading jobs, filtering, choosing Generate vs Generate + Apply, Start/Pause/Stop, per-row Apply/Files/Mark applied, toggles, active person, AI engine.
---

# bot-operate

Operate the bot through its UI like the user: find by id → `click` / `fill` → read `#status`.
Ids are from `C:\first-step-of-income\.dev\brightstar-bid-bot\popup.html`; if one is missing, grep `popup.html` and update
this file. Background (Q&A bank internals, sheet / Apps Script, Slack messages, history) →
`reference.md` in this folder, read only when needed.

**Scope of settings:** stored in that Chrome profile's extension storage, shared by all bot
persons in that profile, **not** shared with other Chrome profiles. Set per `profiles/<id>.md`.

## Token budget — read cheap, snapshot only to act

A `take_snapshot` of the bot window or an apply form is 5–30k tokens; a screenshot ~1.5k. The
scripts below return < 1k. Rules:
- **Polling / "what's the state?"** → script A or B only. Never snapshot to poll.
- **Apply form** → script C first; snapshot only the moment you need uids to click/fill, and
  don't re-snapshot after every field (re-snapshot after uploads / step changes only).
- **Confirmation check** → script D, not a screenshot.
- **Screenshots** only when layout itself is the question. Not for the user and not for CAPTCHA
  alerts (script C reports the CAPTCHA; the dashboard no longer shows screenshots — user, 2026-11-29).
- `list_pages` once per bind / after tab changes, not every poll.
- **Need a uid? Snapshot to a file, grep it** (2026-11-29): `take_snapshot` with
  `filePath: <scratchpad>/<tab>.snap.txt`, then `grep -n -i "load from sheet\|button \"Start"` on it.
  The bot window snapshot is ~95 KB (≈24k tokens) inline; the grep is ~100. Re-grep the same file
  for more uids until the page changes. Inline snapshots only for a form you must read as a whole.
- **Waiting = one foreground call:** `node scripts/wait-bot.js <person> 9` (Bash, tool
  `timeout: 600000`) returns when the batch pauses / completes / goes offline or a dashboard message
  arrives; `--subagent` returns when a subagent stops. Not in the background (each background
  completion wakes the session for 3–4 full-context calls) — except one `… 60` wait for a long
  build stretch. Never script-A polling, never a separate `cli.js wait`. Loop: `apply-run` §3.

**Where the tokens go (measured 2026-11-29, one 16 h session, 403M tokens, 98 % cache re-reads):**
main session 224M (786 calls × 284k context; 150 idle wake-ups ≈ 40 % of it), hand-off subagents
109M (36 rows, median 31 calls × 77k), bot-fix subagents 68M (12). Tool output is minor. Cost =
**calls × context**, so: (1) **fewer calls** — several tool calls in one message, one `fill_form`
instead of many `fill`/`click`, foreground waits, no status-only messages; (2) **smaller context** —
auto-compaction at 150k (`.claude/settings.json`), hand-off rows in the `handoff` subagent
(`apply-run` §3), file snapshots, no inline screenshots; (3) **bot fixes in one batch**
(`blocker-fix` §3.5). Per-apply numbers: dashboard
Live tab → *Tokens per apply* (`node dashboard/cli.js tokens`), booked by the `#<row>` in your
`cli.js status` line — **post a status with `#<row>` before working a row**, and one without a row
("… · polling") after it, or the calls land on the wrong row. Queue-wide subagents (Outlook pre-check, row removals) → post a row-less status first (11-29: they were booked to #46). A row-less status carries **no `#<n>` token at all** (write "row 4 (Q46)", not "#4 (Q46)"): the first `#<n>` in the line books the calls to that row.

Scripts live in `C:\apply-control\scripts\cdp\` — call them with `evaluate_script`
`sourcePath` (no code in the call) and `waitForStableDom: false`. A–D are read-only. Not every other
file there is: `adp-wfn-questions.js` (workforcenow.adp.com screeners only; clicks radios + Next up to
Review) and `workday-next.js` (presses Save and Continue) act on the apply tab. Read a script's header
before running it or naming it in a subagent brief.

| | File | Run on | Returns |
|---|------|--------|---------|
| **A** | `bot-state.js` | bot page | `#status`, now-working, batch state, mode, submit, filter, counts by status, applied, rows needing attention (~400 tokens). Also works on the SW (`serviceWorkerId`; DOM fields come back empty) |
| **B** | `queue-pending.js` | bot page | next 15 pending rows: `row \| company \| title \| host` (queue review) |
| **C** | `form-summary.js` | apply tab | url, title, empty required fields (a picked react-select counts as filled), panel text, visible buttons, `captcha` + `captchaKind` (recaptcha / hcaptcha / turnstile / datadome / block-page = Cloudflare or DataDome block page) for a challenge that is **on screen**; `captchaIdle` = widget loaded but hidden (invisible hCaptcha fires on Next; an expired challenge hides again). Walks open shadow roots (SmartRecruiters oneclick) and same-origin iframes (iCIMS); cross-origin frames (embedded Greenhouse) stay invisible → snapshot to a file + grep |
| **D** | `confirm-check.js` | apply tab | `confirmed` + the matched thank-you / received sentence |
| **E** | `queue-dump.js` | bot page, with `filePath` (scratchpad) | whole queue + the person's applied-company history into a file, nothing inline. Then `node scripts/queue-review.mjs <dump> [dry-run file]` → one line per open row (pending, or built and not applied yet = `BUILT`; the dry run itself reads pending rows only) tagged `P=` (pre-check skips it), `SAME-JOB` (link already applied), `CO-APPLIED`, `DUP[rows]`, `L=` (run-log hit) + the rows the pre-check does not cover (queue review, `apply-run` §2.5) |
| — | `scripts/snap-row.mjs` (node, not CDP) | a bot-window snapshot file | `node scripts/snap-row.mjs <snapshot-file> <row>… [--btn="Mark skipped"]` → one line per row: row, title, company, status, button uid (pipe-separated; the status can be the cosmetic NOW badge). A row's buttons come AFTER its number / title / company lines → check the uid block with `grep -n -B16 -A3 'uid=<uid> '` before the click |

Marks (Mark applied / Mark skipped) take ~6 s to land: wait 7 s, read `job_queue`, never click the same mark twice.
When the sheet write goes first they can take 15–80 s (popup re-renders): re-read `job_queue` before any second click.
Scratch files (snapshots, dumps) go to `runs/.tmp/` (git-ignored).
A script on the ChatGPT tab never returns `document.title`: it holds the whole prompt (huge output) — find the tab by its URL.

Need something else? Write a small read-only script returning just those fields; save it there
if it'll be reused.
## Bid tab — jobs queue

Status bar: `#status` (bottom). Read it (script A) after every action.

| Control | Id / name | Notes |
|---------|-----------|-------|
| Allow batch process | `#allowBatchYes #allowBatchNo` | Must be **Yes** to see the queue |
| Load from | CSV / Google Sheet buttons | |
| Jobs sheet URL | textbox "Jobs sheet URL" + **Save URL** (`#saveJobsSheetUrlBtn`) | From profile file |
| Capture tab | textbox "Capture tab" | e.g. `US-SF-Jobs` |
| Load from sheet | `#loadSheetJobsBtn` | Ingests jobs → queue. Never starts. Sheet errors → `reference.md` |
| CSV | `#csvFile #csvRefresh #csvPinFile` | Upload = **fresh queue** (old statuses dropped). `upload_file` only reads files under the MCP `--workspace` roots → copy the CSV to `C:\apply-control\.uploads\` (git-ignored). If `#status` doesn't show "Parsing CSV…", dispatch `change` on `#csvFile`. Source: `C:\brightstar-sf-job-capture\download\jobs_latest.csv` (all boards) |
| Source filter | `#filterBuiltin #filterHimalayas #filterGreenhouse #filterDice #filterJobright #filterWorkday #filterEtc`("Other") `#filterAll` (`#filterLinkedIn` — never, rule 11) | By job **link host**. Hint `#sourceSubmitHint` says what Start will do |
| Counters | QUEUE / DONE / APPLIED / PENDING / SKIPPED / ERROR | Script A `by` gives the same numbers |
| Output folder | `#outputDir` | Defaults to person sheet tab |
| **Batch mode** | `#batchModeGenerate` "Generate" / `#batchModeApply` "Generate + Apply" (storage `batch_run_mode`) | **Generate** = build files only. **Generate + Apply** = build N → apply N → build N+1, any filter. **LinkedIn rows never applied.** Policy: `batch-apply-policy.js` |

**Before clicking a source filter:** read `all_us_jobs` and `job_queue` lengths (read-only). A
filter click rebuilds the queue from `all_us_jobs`; if `all_us_jobs` is empty, stop and ask.

## Queue controls

| Control | Id | Meaning |
|---------|----|---------|
| Start | `#batchStart` | Runs pending rows per Batch mode; also resumes a paused batch / retries a paused apply |
| Pause / Skip / Stop | `#batchPause #batchSkip #batchStop` | Skip = current row |
| Sync with sheet | `#syncSheet` | Reconcile queue with sheet Ready/Applied |
| Save JSON | `#forceSaveChatgpt` | AI JSON on page but not harvested |
| Retry errors | `#retryErrors` | Re-queues error rows **and starts the batch** |
| Clear queue / Reset | `#clearJobs #reset` | **Ask the user first** — destructive |
| Queue list | `#queueList`, `#queueSearch`, `#queueNowWorking` | Row actions: open link, Files, Remove (pending only; a removed row comes back at the next sheet load — for a repeat or misfit use the row's **Mark skipped** instead, pending rows have it too), Retry (error), **Mark applied ✓**, **Apply**. **Use the `click` tool, never a page script** (rule 2; a state-changing `evaluate_script` on the bot page is denied): `select_page` the bot window with `bringToFront` (else the click times out), snapshot to a file, grep the company with `-A` for its `button "Remove"`, click once. The confirm dialog is at the end of the next snapshot as `"Remove job?"`, `"<Company> — <Title>"`, buttons Cancel / Remove (grep `Remove job`; it is not printed as `alertdialog`) — check it names the right job, then click that Remove. A click on a row button while the dialog is open hits the overlay and cancels it. The list re-renders twice within ~3 s of a removal and the row uids change → wait 3.5 s, new snapshot; the header buttons keep their uids |
| Mark skipped ⏭ | row button | Sheet `Skipped — <reason>`; Start never reopens it. Opens a native `window.prompt` → `click` the button, then `handle_dialog` accept with `promptText: "<reason>"` (short: closed / hybrid/on-site / non-US / duplicate of applied row N / needs review). Find the row by `.queue-item` whose **first line** is the row number (any-line match hits ATS scores). In storage a hand skip is `skippedByHand: true` + `error: "Skipped — <reason>"` and the button becomes "Undo skip"; a **pending** row also becomes `status: "skipped"` (12-01: pending 106 → 60, skipped 54 → 100), a built (`done`) row keeps its status (script A still counts it as done). On pending and built rows (row buttons in the snapshot: Open files / Remove / Mark skipped / Build files first; grep `uid=\S+ "<row>"$` with `-A 7` for the block: row number, title, company, status badge, source badge, buttons). The list re-renders 3–6 s after each mark (up to ~10 s) and every row uid changes → wait ~6 s and take a new snapshot per row; a click that "did not become interactive" → retry once. That is ~5 calls per row, so more than ~5 rows go to ONE queue-wide subagent (row-less status first; 12-01: 46 rows = 247 calls, 20 min). A "NOW" badge left on the last skipped row while the batch is idle is cosmetic |
| Mark applied ✓ | row button | Sheet Applied + queue `applied`. Only after a confirmed submission by hand. On `done` rows and on not-yet-applied **duplicate** skips. Bot window in front first (`select_page` + `bringToFront`), else the click times out; the bot can also pick up the confirmation page itself ~3 s after a hand submit → re-read the row before clicking |
| Apply (row) | row button | Manual apply assist (opens job + panel). Non-hosted rows get marked Applied on the sheet when opened — don't use it just to "check" a row |

Row statuses: `pending`, `running`, `done`, `skipped`, `error` (+ `applied`, `applyAttempted`,
`applyAttempts` (max 2 per batch), `inactive`, `error` text).

## Apply assist

| Control | Id | Notes |
|---------|----|-------|
| Autofill enabled | `#autofillEnabledToggle` | |
| Allow auto submit | `#allowSubmitToggle` (storage `allowSubmitOnAssist`) | Only per profile file / user (rule 3) |
| API Custom Q&A | `#openaiQaToggle` | AI answers leftover questions |
| Autofill / Auto Apply / Custom Q&A | buttons | Act on the active tab |
| Q&A bank | `#qaOpenEditorBtn`, learn mode `#qaLearnToggle` | Editor rows win over scraped/AI rows; internals → `reference.md` |
| Clean junk Q&A | `#qaPruneJunkBtn` → confirm **Clean** in `[role=alertdialog]` | |

Batch submit = Batch mode + `ats/adapters.js` (adapter sites submit; others fill and pause).
External Indeed is never auto-submitted.

## Other sections

- Manual bid: `#toggleManualPanel`, `#jobTitle #companyName #jdLink`.
- Indeed grab: `#indeedGrabApply`, `#indeedGrabOnly`.
- Person: `#profileSelect`; inline editor `#inlineProfileSelect #inlineRoleTrackSelect`, `#inlineProfileSave`.
- AI engine: `#aiProviderChatgpt #aiProviderClaude #aiProviderClaudeApi #aiProviderOpenai #aiProviderCodex`. **Default Codex** (unset `ai_provider` → Codex, bot 39bc54e, user 2026-11-29, all profiles); a Codex build failure falls back to the ChatGPT tab for that row only (f9f06f4; row gets a "ChatGPT" badge, `codexFallback: true`; Codex rate limits do not fall back). Same-company skip: `#skipSameCompanyToggle` (018d1dc; since 6180559 also against storage `applied_companies`, the per-person applied-company history that survives a sheet load). Hybrid / on-site skip: `#skipHybridOnsiteToggle` (6180559, pre-check code `hybrid_onsite`). Both per `profiles/<id>.md`.
- Resume style: `#templatePickerTrigger` opens the picker (`#templateSelect` holds the value, e.g. `orange-banner`), accent `#templateAccentSwatches`; set once per session from the profile file (`apply-run` §1).
- Settings tab: `#spreadsheetUrl #sheetsWebAppUrl #sheetTabName`, pacing `#chatgptJobGapSec #chatgptHardPauseHits`, Slack.
- In-page Autofill panel: `[data-brightstar-autofill-panel]` on supported hosts — fills from
  profile + Q&A bank, uploads the row's PDFs, lists unanswered required questions (script C reads it).

## Where behaviour lives (for blocker-fix)

batch loop, sheet, `mark_queue_job_applied` → `background.js`; batch apply policy →
`batch-apply-policy.js`; apply orchestration → `autofill-runner.js`; DOM fill →
`content/autofill.js`; panel → `content/autofill-panel.js`; submit policy → `ats/adapters.js`;
Workday policy → `content/workday-engine.js`; Indeed hosted/external → `indeed.js`; source
filter → `csv.js`; popup → `popup.html` / `popup.js` / `popup.css`; Slack text → `slack.js`.
