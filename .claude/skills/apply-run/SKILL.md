---
name: apply-run
description: Run a job-application session with BrightStar Bid Bot for an enabled Chrome profile (Avash default, Lewis) — preflight, set Batch mode and submit per the profile file, load jobs from the sheet, get queue approval, Start, then drive the build → apply loop (bot submits on adapter sites, Claude finishes paused rows and clicks Mark applied), verify, and write the run log. Use when the user says "apply", "go", "run the bot", "start bidding", "work on <person>", or asks Claude to process the jobs queue.
---

# apply-run

## 0. Inputs

- Person → bot profile id (`profiles/index.md`) → `profiles/<id>.md` (session settings).
  No person named → Avash. Person data comes from the bot, never from these files.
- Session overrides from the user: filter, cap, submit, batch mode.
- Log as you go in `runs/YYYY-MM-DD-<id>.md` (format: `runs/README.md`).

Talk to the user through **Mission Control** first (`mission-control`): post a `cli.js status` line at
start and at each row, ask with `cli.js say "Q<n> …"`, wait with `cli.js wait`; their dashboard messages
arrive as `[Mission Control]` context. Slack (`slack-chat`) stays as mirror/fallback: create
`runs/.slack-live` at start (delete it at Close); every stop ends with a specific Q<n> question, which
the Stop hooks relay to both. Terminal messages still work too.

## 1. Preflight (stop and ask on any failure)

1. `browser-connect` → bound bot page, right person, current build (`#batchModeApply` exists).
2. Match the bot to the profile file, clicking like the user would:
   Allow batch process = Yes · Load from = Google Sheet · Jobs sheet URL + **Save URL** ·
   Capture tab · source filter · **Batch mode** · **Allow auto submit** · Autofill on · AI engine ·
   **Resume style** (`#templateSelect` via `#templatePickerTrigger` + accent `#templateAccentSwatches`).
   Never turn submit on unless the profile file / user says so.
   **Resume style once per session, before Load / Start (user, 2026-11-22):** read the current
   template + accent; profile file has a value → set it; none → ask the user, then record it.
3. `?` fields in the profile file → ask the user once, then write the answer into the file.
4. AI tab: the bot opens one if missing; a login page → ask the user.
5. Baseline counters (QUEUE / DONE / APPLIED / PENDING / SKIPPED / ERROR).

## 2. Load and review

1. **Load from sheet** (`#loadSheetJobsBtn`) — the user's primary source; wait for `#status` to settle.
   Fallback only (keep it working): CSV upload of `jobs_latest.csv` via `.uploads/` when the capture
   tab lacks the wanted source (e.g. no Dice rows). Ask before switching a profile to CSV.
2. Read per-source counts and the first ~15 pending rows with `bot-operate` scripts A + B (no snapshot).
3. **LinkedIn rows** (`linkedin.com` links, "LI" in the counts): never applied (CLAUDE.md rule 11).
   Offer to remove them with the row trash before Start so no generation time is spent on them.
4. **Pre-check dry run (bot 2026-11-22):** from the bot page (read-only, nothing changes):
   `() => chrome.runtime.sendMessage({ type: "precheck_queue", dryRun: true })` → rows the bot will
   skip at Start (closed / non-US / state residency vs the person's state / required relocation),
   plus `groups` (self-submit vs hand-off counts). Include it in the queue review. At **Start** the
   bot marks those rows skipped (reason in the row, `precheck_log` in storage; nothing deleted) and
   also skips, row by row, same-requisition / same-employer-and-title reposts of applied or built rows.
   A wrong skip → `precheck_restore` with `csvRow` is a state change: only on the user's say-so.
5. Show the user; flag obvious misfits (wrong track, non-US, duplicates) and offer to remove them.
6. **New CSV / sheet load:** check pending rows have no `jobDir` from an older CSV (row numbers
   get reused; fixed in the bot 2026-11-15, still verify) and that Autofill is still on.
   (Hydration still points reposts at another row's folder by company + title — e.g. 11-22 rows
   218/254 → row 47's folder. The bot's reuse step ignores those; only own-row folders are reused.)
7. **Wait for "go"** unless the profile pre-approves. Cap = profile value (default 25); for a
   first run on a profile/build, start with 3 and watch each one.

## 3. Run — Batch mode "Generate + Apply"

1. `#batchStart`. Wait with **`node scripts/wait-bot.js <person> 9`** in the background (zero model
   calls until the batch pauses / completes); poll with **`bot-operate` script A only** (never `take_snapshot` / screenshot
   to poll), update `cli.js status` only when the row or status changed, and act on any
   `[Mission Control]` messages (Slack tab only as fallback, `slack-chat`).
   **Pacing:** while a row is generating (ChatGPT/Codex), poll every 2–3 min — a build takes
   minutes and each poll costs tokens; while the bot applies on an adapter site, 60 s. Sleep
   between polls with `cli.js wait --timeout <s>` (a dashboard message wakes you early).
   **Order (bot 2026-11-22):** built rows first, then new builds, each by site tier — Workday,
   Greenhouse, Lever, Ashby, Dice, hosted Indeed / Jobgether, and the hand-off group (Builtin,
   Himalayas, Jobright, other employer pages) last. So the bot clears self-submit rows alone and the
   hand-off pauses come together at the end. Old order: storage `batch_priority_order = "queue"`
   (user decision only).
   **Screening questions: Codex first.** A Codex failure retries once on a new thread, then falls
   back to the GPT tab as before; the OpenAI API key path (assist toggle + key) and the `chatgpt`
   engine stay available — never remove those methods (user, 2026-11-22). Still unanswered → the
   row pauses as "required field unanswered".
2. Per row the bot builds files, then opens the job and autofills:
   - **Adapter site** (Dice, Greenhouse, Workday, Lever, Ashby, Jobgether, hosted Indeed):
     bot submits, marks Applied, closes the tab, cools down, next row. Spot-check the first few.
   - **No adapter / blocker** → `#status` "Row N: … Batch paused". Then:
     1. `select_page` the apply tab; load the site skill by host (routing table in `site-other`).
     2. `bot-operate` script C (empty required fields, panel, CAPTCHA), then one snapshot to act.
        Finish the form (aggregators: click through to the employer ATS); answers from
        profile / Q&A bank / user — never invented.
     3. Submit (profile allows) → confirm the thank-you / "application received" page (`bot-operate` script D).
     4. Row **Mark applied ✓**.
     5. **Close the row's tabs** (rule 12): the apply tab plus any listing / ATS / verification
        tabs it opened (`close_page`). Never the bot window, ChatGPT, Outlook or dashboard tabs.
        Same after a skip (closed job, already applied, misfit). Stays open: a tab waiting on the
        user (CAPTCHA, open `Q<n>`) and any **error / unfinished row's tab** — leave it as it is
        for the user to review or continue, and note it in the run log + dashboard.
     6. `#batchStart` to resume.
   - **Token saver — hand-off rows in a subagent (trial 2026-11-29):** the main session's context
     is 300–450k tokens, and every call re-reads it; a hand-off form takes 30–80 calls. Run steps
     1–3 above in a fresh `general-purpose` Agent instead (its context starts ~20k). Brief it with:
     person + `profiles/<id>.md` path, row #, company, title, apply tab `pageId`, site skill name,
     "follow CLAUDE.md rules 2, 5, 6, 11; snapshot to file + grep; no screenshots;
     submit only if the form is complete; never Mark applied — return `applied: <confirmation
     sentence>` | `blocked: <why + tab state>` | `question: <Q text + options>`". Since user Q16 (2026-11-29) the
     subagent also does 4–6 (Mark applied / Mark skipped, close tabs, Start) — see the brief; the main
     session only reads its one-line result, spot-checks with script A, and logs it. Post `cli.js status "… #<row> …"` first so
     the subagent's tokens book to that row. Compare rows on the *Tokens per apply* table and
     record the result here. **Brief = `templates/handoff-brief.md`** (standing rules; the prompt adds only row, pageIds, site skill, blocker). **Scope (user Q2, 2026-11-29): all hand-off rows**, including login
     walls / sign-ups / email codes (the subagent handles them per rule 6) and CAPTCHA rows (the
     subagent returns `question:` with the CAPTCHA kind and tab, no screenshot; main session posts the `Q<n>` alert).
     The subagent may read the person's **Outlook tab** for verification links / codes (user Q4,
     2026-11-29; read-only as rule 6) — give it the Outlook `pageId` in the brief.
   - **Can't finish** (CAPTCHA, login, MFA, closed job) → `blocker-fix`. To move on without
     applying: `#batchStart` again (second attempt exhausts the row) or `#batchSkip`.
   - **External Indeed**: bot fills, never submits; finish on the employer site if allowed, then Mark applied.
3. Every blocker → `blocker-fix` (fix now, then fix for next time, then log).
   **Repeats (2026-11-17):** a fresh Load from sheet can bring back rows applied in earlier runs (#191 = #27, #216 = #44,
   #257 = #205). At each pause, grep `runs/*.md` for the company and search the person's Outlook
   ("Thank you for applying", "received your application") before applying; same company, any title (Avash + Lewis — user Q10 2026-11-29) already applied → Mark skipped
   "already applied <date>". While paused, also remove pending repeats / non-US rows (Remove is disabled while running).
   **Skip only at a pause**: `#batchSkip` during generation leaves the ChatGPT chat on the skipped job and the next row's
   cover letter can fail (#266).
   **Parking a paused row mid-form** (waiting on a `Q<n>`): `#batchSkip` then `#batchStart` does **not** move on —
   Start resets the skip flag and re-runs the paused row first, navigating its tab away (Workday step answers not yet
   saved are lost; #163, 2026-11-22). Use the row's **Mark skipped** ("On hold - … Q<n>") and then Start; finish the
   row by hand after the answer and **Mark applied**.
4. Stop and tell the user on: cap reached, rate-limit / CAPTCHA storms, the same failure 3× on one site.

**Session length (user Q16 B, 2026-11-29):** every call re-reads the whole context; after ~10 rows (or
~300k context) write `runs/<date>-<id>.handover.md` (counters, rows on hold + their Q<n>, tab ids, open
bot changes) and ask the user to start a fresh session (dashboard "Start headless run", *Continue* unticked,
prompt "/bid avash all — resume from runs/<date>-<id>.handover.md").

## 3b. Run — Batch mode "Generate"

The bot only builds files. If the user wants applications anyway, use each done row's **Apply**
(note: non-hosted rows are marked Applied when opened), run the Autofill panel, submit only if allowed.

**Generate ahead, apply later (user OK 2026-11-22; skill `build-then-apply`):** run the whole queue in **Generate** (e.g.
overnight; pre-check and duplicate skips run here too), then switch to **Generate + Apply** and
Start: the bot's backlog applies every `done` row from its saved folder (no new ChatGPT build),
self-submit sites first, hand-offs last. A row whose files already exist in its own folder is
marked `done` instead of rebuilt.

## 3c. Parallel mode — Avash + Lewis together

**ON HOLD (user, 2026-11-22): run them one after the other.** Procedure and risks → `parallel.md`
in this folder; read it only if the user re-enables `/bid both`.

## 4. Verify

- Applied = confirmation seen on the page **and** the row is Applied (sheet `Applied M/D/YYYY`).
- Optional: Gmail connector — confirmation emails in the session window (ask first).
- Built rows have `jd.txt`, `*_Resume.pdf`, `*_Cover Letter.pdf` in the output folder.

## 5. Close

Run log: counters before/after, a row table for anything not cleanly applied, skill/code
changes, open items, and the token table (`node dashboard/cli.js tokens 30`). Tell the user in a few lines.
