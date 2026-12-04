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

Talk to the user through **Mission Control** first (`mission-control`). **Status updates only when a
person's queue is finished (user, 2026-12-04, standing)** — no per-row `cli.js status` in loop steps
B / C (their status commands are dropped); `Q<n>` alerts (CAPTCHA, questions) still go out at once.
In their place, per row: `node dashboard/cli.js tag "<Person> #<row> <company> (<site>)"` in step B (quiet:
books the *Tokens per apply* table, nothing shown) and the run-log line in step C. Ask with
`cli.js say "Q<n> …"`; their dashboard messages arrive as `[Mission Control]` context on your next tool
result, and the waits in §3 end early on one. Slack (`slack-chat`) stays as mirror/fallback: create
`runs/.slack-live` at start (delete it at Close); every stop ends with a specific Q<n> question, which
the Stop hooks relay to both. Terminal messages still work too (read when the running wait returns, ≤ 9 min).

### Standing decisions — never ask these again (user, 2026-11-29)

The end-of-turn question must be about a **real open decision**. Check the profile file and this list
first; ask only what neither answers.

| Situation | Do without asking |
|-----------|-------------------|
| Queue review after Load from sheet (Avash, Lewis) | Filter All, delete LinkedIn rows, Start (no "go" needed) |
| Cap | No cap — run until the queue is empty (stop only on rate limits, CAPTCHA storms, same failure 3×) |
| AI engine at its message limit ("You've reached our limit of messages per 24 hours"; Codex and the ChatGPT tab share it) | AI screening answers and new builds are down until it resets. Built rows still get applied: hand-offs without Custom Q&A, free text from profile / resume facts only, clear any field that holds the notice. Bot ≥ 520713e never types or saves the notice and holds the limited engine 15 min. Tell the user once, at the stop |
| Extension reloaded while the batch was paused | The batch comes back idle → press Start again (built rows apply from their folders) |
| One person's queue empty, another person queued next | Go straight to the next person; dashboard status only, no summary stop |
| Row already applied (run logs / Outlook / ATS "already applied" / 409 duplicate) | Mark skipped "already applied …", close its tabs |
| Job closed, non-US / country-only, wrong job behind the link | Mark skipped with the reason, close its tabs |
| Federal / government-contractor job (user, 2026-12-04): clearance, public trust, NACI / background investigation, ANC / tribal-shareholder or 8(a) preference questions, agency client (DoD, VA, DHS, …) | Mark skipped "federal project", close its tabs; never ask. At queue review skip rows whose title / company / `jd.txt` show it (e.g. Trilogy Federal, Koniag, Powerhouse, Anduril). Bot ≥ 2b862f4 skips them itself in the pre-check (`federal_project`, always on) — then only catch what it misses |
| Faith / belief attestation (user, 2026-12-04): a Statement of Faith, a signed belief or mission-of-faith pledge, a pastor reference, "describe your relationship with Jesus" and similar (e.g. Prison Fellowship) | Mark skipped "faith attestation", close its tabs; never ask. At queue review skip rows whose `jd.txt` or form asks for it. Bot ≥ 0635457 skips them itself in the pre-check (`faith_attestation`, always on) |
| CAPTCHA row whose tab got closed / that the user did not clear | Leave it skipped "On hold - CAPTCHA …"; alert once on the dashboard, never ask again whether to reopen |
| ATS sign-up wall, email verification | Handle it (CLAUDE.md rule 6) |

Still asked: CAPTCHA / MFA, unknown backbone facts or EEO values, a salary or authorization question
the profile can't answer, behaviour-changing bot code.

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
   skip at Start (closed / non-US incl. pay in another currency / state residency vs the person's
   state / required relocation; hybrid / on-site when `#skipHybridOnsiteToggle` is on, also titles
   with an office rhythm like "Onsite 4x week"; the same job already applied, always on
   (`same_job_applied`: the row's link is in the applied history, bot ≥ c6e7af0); a company
   already applied to when `#skipSameCompanyToggle` is on — from the queue and from `applied_companies`,
   the applied-company history that survives a sheet load, bot ≥ 6180559; company names are compared
   without spaces and without a trailing .com / .net / .io / .org),
   plus `groups` (self-submit vs hand-off counts). It reads **pending rows only** (after a build it
   answers "0 open rows"; `queue-review.mjs` below also lists built rows). Include it in the queue review. At **Start** the
   bot marks those rows skipped (reason in the row, `precheck_log` in storage; nothing deleted) and
   also skips, row by row, same-requisition / same-employer-and-title reposts of applied or built rows.
   A wrong skip → `precheck_restore` with `csvRow` is a state change: only on the user's say-so.
5. Show the user; flag obvious misfits (wrong track, non-US, duplicates) and offer to remove them.
   **Review in one pass (12-01):** save the dry run (`filePath`) and `bot-operate` script E
   (`scripts/cdp/queue-dump.js`, `sourcePath` + `filePath`) to the scratchpad, then
   `node scripts/queue-review.mjs <dump> [dry run]` → one line per open row (pending, or built and
   not applied yet = `BUILT`) tagged `P=` (the
   pre-check takes it), `SAME-JOB` (its link is in the applied history), `CO-APPLIED`, `DUP[rows]`,
   `L=` (run-log hit), and a summary of what the pre-check does not cover.
   Pre-approved queue: **Mark skipped** before Start (row button, `bot-operate` Queue controls; it
   stays on the sheet, a Removed row comes back at the next load) what the dry run does not list but
   the profile file rules out or the history / a run log shows as applied — a `SAME-JOB` row (12-01:
   27 of 106 pending rows were jobs applied in earlier runs; bot ≥ c6e7af0 skips these itself as
   `same_job_applied`, so a `SAME-JOB` row without `P=` is a link the bot reads differently → skip
   it by hand + Fix backlog), hybrid / on-site for a remote-only person, a non-US posting it missed
   ("Pan India", a posting written in another language with residence there required), a
   company applied to in an earlier run or under another spelling, all but the best-fit row of a
   `DUP` group, a posting that is not a job, a requirement the profile does not have (a required
   language → skip "needs review" and tell the user), a title off the person's track that the misfit
   filter passes (marketing strategy: CRM Strategist, Lifecycle, Growth Marketing → skip "needs
   review" and tell the user). When the kept row of a `DUP` group drops out later (hybrid, closed) →
   Undo skip on the next-best row of the group and check that one. More than ~5 rows → ONE queue-wide subagent
   does the clicks (row-less status first); verify its list in storage (`skippedByHand`) before
   Start. One run-log line with each row and its reason.
6. **New CSV / sheet load:** check pending rows have no `jobDir` from an older CSV (row numbers
   get reused; fixed in the bot 2026-11-15, still verify) and that Autofill is still on.
   (Hydration still points reposts at another row's folder by company + title — e.g. 11-22 rows
   218/254 → row 47's folder. The bot's reuse step ignores those; only own-row folders are reused.)
7. **Wait for "go"** unless the profile pre-approves. Cap = profile value (default 25); for a
   first run on a profile/build, start with 3 and watch each one.

## 3. Run — Batch mode "Generate + Apply"

**The loop — 3 model calls per hand-off row (2026-11-29).** Cost = model calls × context. Measured on
a 16 h session: every background command or subagent that finished while the main session was idle
woke it for 3–4 full-context calls (150 wakes ≈ 40 % of the main session's tokens). So stay in ONE
turn and wait in the **foreground**:

- **A. Batch running → wait.** `node scripts/wait-bot.js <person> 9` as a foreground Bash call (tool
  `timeout: 600000`). It returns when the batch pauses / completes / goes offline / hits a rate limit,
  or when a dashboard message arrives (attached to the result as `[Mission Control]` lines).
  `"still running"` → run it again, nothing else. Two `still running` in a row = a long build /
  self-submit stretch → one `node scripts/wait-bot.js <person> 60` with `run_in_background`, end the turn.
- **B. Paused on a row → hand it off, all in ONE message:**
  `node dashboard/cli.js status "<Person> · #<row> <company> (<site>) with subagent · <n> applied"`
  + Agent `subagent_type: "handoff"` (prompt: person + `profiles/<id>.md`, row, company, title, apply
  tab pageId, bot window pageId, Outlook pageId, site skill name, the blocker text, scratchpad dir —
  nothing else; the standing brief is that agent's system prompt, `.claude/agents/handoff.md`).
  Page ids change when the MCP re-attaches (RDP ↔ console switch, MCP restart): `list_pages` before the
  brief unless the ids were listed since the last pause, give each tab's URL host next to its id, and
  name the never-touch tabs by their current ids (stale ids got a subagent's calls denied, 2026-12-02)
  + `node scripts/wait-bot.js <person> 9 --subagent` (foreground; returns the moment the subagent
  stops, and its hand-back arrives with that result). `"subagent still working"`, or "finished" but no
  hand-back there (another session's subagent ended) → run the same wait again.
  `handoff` "not found" (session older than the agent file) → `general-purpose` with the prompt
  starting "First read c:\apply-control\.claude\agents\handoff.md and follow it."
- **C. Hand-back → log + next wait, in ONE message:** the run-log line + `cli.js status "<Person> ·
  waiting · <n> applied"` + `node scripts/wait-bot.js <person> 9` (foreground) → back to A/B.
  `question:` / CAPTCHA → add `cli.js say "Q<n> …"` to the same message (the subagent already parked
  the row "On hold" and pressed Start). Site quirks / bot bugs it reported → run-log backlog (item 3).

Rules of the loop:
- **Never `run_in_background`** for waits (except the 60-min one above), `cli.js status|say`, log
  appends or git, and never send one of those short commands as a message of its own: attach it to
  the next real call (several tool calls in one message run in order).
- **Don't end the turn while the batch runs.** Idle for real (batch complete, or everything left waits
  on the user) → end the turn with a `Q<n>`; the dashboard wakes you on the answer.
- **State lives in the run log, not in your context.** The context auto-compacts at ~150k
  (`autoCompactWindow`), so log each row as it closes, rows on hold (Q<n>, tab id) and the bot-fix
  backlog as they happen. After a compaction: run-log tail + script A + `cli.js state` in one
  message (the compact hook reminds you), then carry on.
- Read bot state with **`bot-operate` script A only** (never `take_snapshot` / screenshot to poll), and
  only when a wait result is unclear. Slack tab only as fallback (`slack-chat`).

1. `#batchStart`, then loop A–C.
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
   - **No adapter / blocker** → `#status` "Row N: … Batch paused" → **loop step B** (the `handoff`
     subagent does all of 1–6 below). By hand only when no subagent can be spawned:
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
   - **Hand-off rows go to the `handoff` subagent** (user Q2 + Q16, 2026-11-29): a form takes 15–60
     calls, and in the subagent each re-reads ~50k instead of the main context. It does 1–6 (Mark
     applied / Mark skipped, close tabs, Start); the main session reads its one-line result, logs it,
     and spot-checks with script A now and then. **Scope: all hand-off rows**, including login walls /
     sign-ups / email codes (rule 6; it may read the person's Outlook tab, read-only — user Q4) and
     CAPTCHA rows (it parks the row and returns the CAPTCHA kind + tab; you post the `Q<n>` alert).
     The `#<row>` status in step B books its tokens to that row (*Tokens per apply* table).
   - **Can't finish** (CAPTCHA, login, MFA, closed job) → `blocker-fix`. To move on without
     applying: `#batchStart` again (second attempt exhausts the row) or `#batchSkip`.
   - **External Indeed**: bot fills, never submits; finish on the employer site if allowed, then Mark applied.
3. Every blocker → `blocker-fix` (fix now, then fix for next time, then log) — **batched** (2026-11-29;
   12 per-bug bot-fix subagents cost 68M tokens in one session): during the run, put each site quirk
   and bot bug in the run log's **Fix backlog** (one line: row, host, symptom, what worked). Site-skill
   / `hosts.md` edits: one pass + one commit per ~10 rows or at a quiet moment, not per row. Bot code:
   fix at once only when (a) it is a safety bug (wrong answer filled, wrong submit), (b) the batch
   can't continue, or (c) ≥ 3 queued rows will hit the same blocker; everything else → ONE bot-fix
   subagent for the whole backlog at the end of the session or in a long build stretch (`blocker-fix` §3.5).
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

**Session length (user Q16 B, 2026-11-29 → automatic since the same day):** the context now compacts
itself at ~150k (`.claude/settings.json` `autoCompactWindow`), which does what the "fresh session
every ~10 rows" rule was for without the user restarting anything. Keep the run log current (rows on
hold + their Q<n>, tab ids, fix backlog, pending reload) so a compaction or a restart loses nothing.
A manual fresh session is still fine: dashboard "Start headless run", *Continue* unticked, prompt
"/bid avash all — resume from runs/<date>-<id>.md".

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
- Optional: confirmation mails in the session window — the person's Outlook tab, read-only (rule 6).
- Built rows have `jd.txt`, `*_Resume.pdf`, `*_Cover Letter.pdf` in the output folder.

## 5. Close

Run log: counters before/after, a row table for anything not cleanly applied, skill/code
changes, open items, and the token table (`node dashboard/cli.js tokens 30`). Tell the user in a few lines.
