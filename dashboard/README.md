# Mission Control

Web dashboard and remote control for the Claude agent that runs BrightStar Bid Bot sessions.
Open it from any browser (phone, laptop) with a password. Free: Node built-ins only, no npm
packages, Tailscale Funnel for HTTPS access, and headless runs use this PC's Claude Code login.

## What it does

| Tab | |
|---|---|
| **Live** | Agent state (working / waiting / paused / idle), its status line, every action as it happens, and Start/wake buttons for a headless run (`/bid avash dice`, …) |
| **Bots** | A card for each open bot window (Avash, Lewis): counters, status, queue (rows you can act on first, 50 shown), and the bot's controls: Load from sheet, Start/Pause/Skip/Stop, source filter (never LinkedIn), Batch mode, auto submit, autofill, person, and row Apply / Mark applied / Remove. They run through `dashboard-bridge.js` in the bot window, which clicks the bot's own buttons. The bridge only accepts requests made locally on the server, never through the public link |
| **Live** (top) | **Needs you**: open `Q<n>` questions and pending approvals with an answer box, *Send answer and continue*, *Skip this job*; then **today's work, profile by profile** (active profile first): Built / Submitted / Skipped / Errors / To do tiles, the same numbers per job site, the bot's batch state and the day's job list with times. Today only: the server books each change it sees in a bot's queue (`lib/bots.js`), so the count starts when a row is first seen and resets at midnight (server time). `node dashboard/cli.js bots` prints the same totals under `today` |
| **Live** (tokens) | **Tokens per apply**: model calls, average context, new tokens, cache reads and total per job row (main session + subagents), booked by the `#<row>` in the agent's status line. `node dashboard/cli.js tokens` prints it |
| **Inbox** | The agent's `Q<n>` questions as cards with one-tap answers, plus a chat. Messages reach the agent after its next action, or wake it if it's idle |
| **Approve** | Actions held by an approval gate (default: `git push`). Approve or Deny |
| **Runs** | `runs/*.md` session logs |
| **Settings** | Gates, headless runner, alerts on this device, password |
| Header | **Pause** (hold the agent's next action) · **Stop** (agent ends its turn; a headless run is killed) |

## How it works

```
browser ──HTTPS──► Tailscale Funnel ──► 127.0.0.1:8787  server.js (SQLite in %LOCALAPPDATA%\bidbot-dashboard)
                                              ▲   │
       Claude Code hooks (hook.js) ───────────┘   └── messages / pause / approvals back into the agent
       transcript tail (read-only) → agent text
       runner (claude -p --resume) → headless runs when the agent is idle
       mail runner (claude -p --settings settings.mail.json) → scheduled mail checks (Mail lane)
```

- `hook.js` handles every hook event in `.claude/settings.json`. If the server is down it does
  nothing (fails open), so the agent works as before.
- The dashboard never drives Chrome or the bot. It only talks to the agent (CLAUDE.md rules 1 and 2).
- Secrets: the password is stored as a scrypt hash, and the hook token and data live in
  `%LOCALAPPDATA%\bidbot-dashboard`, outside the repo. Password/OTP/token values and webhooks
  are redacted before they're stored.

## Mail lane

Scheduled mailbox checks (skill `mail-check`) run as their own headless `claude -p` process, apart
from the apply agent, so a mail check can work while an apply session is running.

- **Separate from the apply agent.** A mail run has its own runner ("Mail run" in the feed). Its
  hook events carry `lane: 'mail'` and only write `[mail <person>]` feed lines: the session,
  transcript, busy state, status line, pending messages and auto-wake of the apply agent are not
  touched. The tool output of a mail run (mailbox content) is not stored.
- **One run at a time**, one person per run, in mode `check` (read the inbox) or `answers` (act on
  your answers to its cards). Each run starts with `--settings .claude/settings.mail.json
  --permission-mode dontAsk`, env `BIDBOT_MAIL_RUN=1` and `BIDBOT_MAIL_PERSON=<person>`, and is
  killed after `maxMinutes`. If the settings file is missing, no run starts.
- **Cards are `M<n>`**, with their own counter, next to the apply agent's `Q<n>`. Your answer
  (button, or a chat message like `M3 Send`) goes to the mail answers list and starts an `answers`
  run for that person. It never goes to the apply agent. Dismissing an `M<n>` card counts as
  `Discard` and starts no run.
- **Live tab, Mail strip:** schedule on/off, next check (your time and Eastern), the running check,
  the last result per person, and **Check now** (everybody, works with the schedule off).
- **Who the mail people are** is not set in the dashboard. It is everybody whose Chrome profile is
  enabled in `profiles/index.md` and whose `profiles/<id>.md` has a `## Mail replies` section with
  a mailbox on Outlook on the web (`node scripts/mail/people.js` lists them). An enabled person who
  is not set up shows in the Mail strip as "not set up", with the reason. If `profiles/index.md`
  cannot be read, nobody runs.

Config (`config.json` in the data folder; the schedule is off by default):

```json
"mail": {
  "enabled": false,
  "tz": "America/New_York",
  "times": ["09:00", "13:00", "17:00"],
  "days": [1, 2, 3, 4, 5],
  "persons": null,
  "catchupMinutes": 120,
  "maxMinutes": 25,
  "model": null,
  "settingsFile": null
}
```

`persons`: null = all mail people; a list of short names (`["avash"]`) only narrows and orders
them, it cannot add anybody. `days`: 0 = Sunday … 6 = Saturday, in `tz`. `catchupMinutes`: a slot missed because the server was
down or paused still runs if it is less than this late. `model`: null = the default model.
`settingsFile`: null = `.claude/settings.mail.json` in the workspace. Switching the schedule on
starts with the next slot; a slot already under way is not run.

| Endpoint | Auth | |
|---|---|---|
| `GET /api/mail` | login | State of the lane (also the `mail` field of `/api/state`) |
| `POST /api/mail` | login | `{ "action": "run", "person": "avash" }` (no `person` = all), `{ "action": "enable" }`, `{ "action": "disable" }` |
| `POST /cli/mail-note` | hook token | `{ person, text, alert }`: note in the chat and feed; `alert` also pings Slack |
| `POST /cli/mail-ask` | hook token | `{ person, text, options }` → `{ ok, mid }`: new `M<n>` card (default options Send / Discard) |
| `GET /cli/mail-answers?person=` | hook token | `{ answers: [{ mid, person, answer, ts }] }` |
| `POST /cli/mail-ack` | hook token | `{ mids: ["M3"] }` → `{ ok, n }`: remove handled answers |
| `GET /cli/mail-state` | hook token | Same as `GET /api/mail` |

CLI, for the mail run (`--person` defaults to env `BIDBOT_MAIL_PERSON`; flags are not part of the text):

```
node dashboard/cli.js mail-note [--alert] [--person p] <text | --file f>
node dashboard/cli.js mail-ask --person p [--options "Send / Edit / Discard"] <text | --file f>   # prints the M<n> only
node dashboard/cli.js mail-answers [--person p]     # prints {"answers":[...]}
node dashboard/cli.js mail-ack M3 [M4 ...]
node dashboard/cli.js mail-state
```

**Pause and Stop:** Pause only stops new mail runs from starting (a due slot runs after Resume if it
is still inside `catchupMinutes`); a mail run that is already working goes on. **Stop** kills the
running mail run, drops the queued ones and denies its next action; no mail run starts while Stop
is active (Resume, the apply agent ending its turn, or starting a headless run clears it). The
dropped runs do not come back: the next slot or **Check now** starts the next one. The approval gates are for the apply agent and are not applied to mail runs: their limits
come from the mail settings file.

## Setup (once)

1. **Server**: `powershell -NoProfile -ExecutionPolicy Bypass -File dashboard\install-task.ps1`
   (starts it now and at every logon of this Windows user).
2. **Password**: on this server, run `node dashboard/cli.js setup-code`, open http://localhost:8787,
   enter the code and choose a password (10+ characters). Remote setup is refused.
3. **Remote access (free)**: Tailscale is installed. Sign in once (`tailscale up`, open the link),
   then `"C:\Program Files\Tailscale\tailscale.exe" funnel --bg 8787`. The first time, the command
   prints a link to enable Funnel for your tailnet: open it and click Enable.
   The URL is `https://bidbot.<tailnet>.ts.net`. Nothing needs installing on the phone or laptop:
   open the URL and sign in with the password.
4. **Phone**: add the page to the Home Screen (iPhone: Share → Add to Home Screen; Android: menu →
   Install app), then Settings → *Enable alerts on this device*.

## Operate

- Logs: `%LOCALAPPDATA%\bidbot-dashboard\server.log`
- Restart: `powershell -NoProfile -ExecutionPolicy Bypass -File dashboard\restart.ps1`
- Forgot password: delete `passwordHash` from `%LOCALAPPDATA%\bidbot-dashboard\config.json`,
  restart, then do setup step 2 again.
- Stop public access: `tailscale funnel --bg off`
- Tests: `cd dashboard && npm test`
- Agent-side usage: `.claude/skills/mission-control/SKILL.md`

## Security notes

- Funnel makes the URL reachable from the internet; only the password protects it. Pick a long
  one. Throttling: 5 failed logins per IP → 15 min lock; 30 failed/hour overall → 15 min lock for
  everyone. Every login (and failed attempt) appears in the activity feed.
- Cookies are HttpOnly, SameSite=Strict and Secure over HTTPS, and last 30 days. Changing the
  password signs out every device.
- Headless runs use `--permission-mode auto` (Settings → runner). The gates and Pause/Stop apply
  to them the same way.
