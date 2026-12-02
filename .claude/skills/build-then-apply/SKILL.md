---
name: build-then-apply
description: Two-phase BrightStar Bid Bot run — first build files for the whole queue in Batch mode "Generate", then, when the build batch completes, switch to "Generate + Apply" and Start so the bot auto-applies every built row from its saved folder (self-submit sites first, hand-offs last). `/build-then-apply <person> [source]` (avash default, lewis). Use when the user says "build first, then apply", "generate everything then auto-apply", or wants the queue built ahead (e.g. overnight) before applying.
---

# build-then-apply

Arguments: `<person> [source]` — person as in `bid` (avash default, lewis; nobody else, CLAUDE.md
rule 1); source = `bid` filter arg (default the profile's filter). Background: `apply-run` §3b
("Generate ahead, apply later", user OK 2026-11-22; asked again 2026-11-29 "Build first and after
finishing building start auto-apply").

Batch mode comes from the user here (rule 3): this skill **is** the user's instruction to run
Generate, then Generate + Apply. Allow auto submit still comes from `profiles/<id>.md`, never changed.

## Phase 0 — preflight
1. `browser-connect` (bind profile, build probe) and `apply-run` §1–2 if the session is new
   (settings, Load from sheet, queue review, wait for the user's **go** — rule 4). Mid-session
   (queue already reviewed / running) → skip to step 2.
2. Batch running mid-row → wait for the next pause (`node scripts/wait-bot.js <person> 9`,
   foreground, as `apply-run` §3 step A). A paused row being finished by a subagent → let it finish first (tell it not
   to press Start), so Start doesn't re-run that row and navigate its tab away.

## Phase 1 — build
1. Bot window: click **Generate** (`#batchModeGenerate`, snapshot to file + grep for the uid).
   Verify with `scripts/cdp/bot-state.js` → `mode: "generate"`.
2. Click **Start** (`#batchStart`). Pre-check and duplicate skips run in this mode too.
3. `cli.js status "<Person> · build phase · <done>/<pending> built"` (no `#row`: queue-wide).
4. Wait with `node scripts/wait-bot.js <person> 60` in the background (the one place a background
   wait is right: a build takes hours and nothing needs you) and end the turn — zero model calls
   while it builds. On each wake, in ONE message (state read + the action + the next wait):
   - `Batch complete` → Phase 2.
   - A generation error / ChatGPT stall → `browser-connect` recovery row (reload ChatGPT tab, RDP
     check), then Start again. Same failure 3× → `#batchSkip` at the pause, note it, Start.
   - Rate limit → let the bot cool down and retry (Codex; user 2026-11-29). Stalled / no progress → restart it
     yourself (reload ChatGPT tab, RDP check, Start) without asking the user (user, 2026-11-29).
   - Still running → update the status line only if the built count moved; wait again.
   Built rows show `done`; check a couple of folders have `jd.txt`, `*_Resume.pdf`,
   `*_Cover Letter.pdf`.

## Phase 2 — auto-apply
0. **Repeat sweep first** (Remove / Mark skipped are disabled while the batch runs, so do it here):
   read `job_queue` (read-only) for non-applied rows whose normalized company matches an applied
   row (ignore the blank-employer placeholder "Company"); any title = repeat (user Q10,
   2026-11-29, every enabled person). Also several pending rows at
   one company → keep the best-fit one. **Mark skipped** the repeats ("already applied <company>,
   other title"; pending and built rows both have the button, a Removed row comes back at the next
   sheet load); wait ~6 s for the re-render between clicks, new snapshot per row. Tell the user the
   list in the status line. Bot ≥ 018d1dc does this itself when `#skipSameCompanyToggle` is on
   (profile file), bot ≥ 6180559 also against the applied-company history that survives a sheet
   load, bot ≥ c6e7af0 also skips the same job (its link is in the history) whatever the toggle
   says — then only verify. **After a build the `precheck_queue` dry run answers "0 open rows"** (it
   reads pending rows only), so verify the built rows with `bot-operate` script E +
   `node scripts/queue-review.mjs <dump>`: it lists them as `BUILT` with the `SAME-JOB` /
   `CO-APPLIED` / `DUP` / `L=` tags (`apply-run` §2.5). Handle what it shows and what it cannot see
   (a company spelled differently, a posting in another language the non-US check missed — read the
   `jd.txt` of rows with no location). Do this at the queue review **before the build** too (there
   with the dry-run file), so no files are built for repeats (12-01: 46 of 106 pending rows went out there).
   The **Outlook repeat sweep** (`apply-run` §3 Repeats) belongs at that review too, before the build
   (12-01: 13 built rows turned out to be Outlook repeats, their builds wasted); before Start repeat
   it only for rows added since.
   Applications older than the run logs are invisible to this sweep (12-01: two built rows had been
   applied to months earlier; each cost a hand-off, and a self-submit row would have gone out twice) →
   for built rows whose company has no run-log line, search the person's Outlook ("Search in all
   folders", read-only) per company in ONE queue-wide subagent (row-less status first) and Mark skipped
   the hits before Start.
1. Click **Generate + Apply** (`#batchModeApply`); verify `mode: "apply"` and `submit` = the profile
   value. Reload nothing — unless bot fixes are waiting: the batch is idle between the phases, so
   this is the place to reload the extension in every enabled profile (build probe, ChatGPT tab
   reload: `browser-connect`) before the sweep in step 0.
2. Click **Start**. The bot applies the `done` backlog from saved folders (no new ChatGPT build),
   Workday → Greenhouse → Lever → Ashby → Dice → hosted Indeed/Jobgether → hand-offs last.
3. Loop as `apply-run` §3 (steps A–C): foreground `wait-bot.js <person> 9`; each pause → one
   `handoff` subagent + `wait-bot.js … --subagent` in the same message (it closes the row and
   presses Start); CAPTCHA / question rows are parked "On hold - Q<n>" with the tab open. The
   context compacts itself at ~150k, so keep the run log current (no fresh-session rule any more).
4. `Batch complete` → `apply-run` §4–5 (verify, run log, close).

## Log
Run log `runs/<date>-<id>.md`: one line at the switch to Generate, at Batch complete (built /
skipped / errors), at the switch to Generate + Apply, then rows as usual.
