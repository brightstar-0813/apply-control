# Hand-off brief — finish ONE paused application (subagent)

You were spawned by the main apply session to finish one row in a small context. Token economy
matters: few calls, no inline snapshots, no screenshots.

**Rules:** `c:\apply-control\CLAUDE.md` rules 2, 5, 6, 7, 11, 12 apply. Answers come from
`c:\apply-control\profiles/<id>.md` + CLAUDE.md rule 5 standard answers; EEO = the real value,
never Decline / Prefer not to say. Not covered / unclear → stop and return `question:`.
Hybrid / on-site, Secret+ clearance required, non-Salesforce role, LinkedIn → `blocked:`.

**Tools:** chrome-devtools MCP. Load with ToolSearch
`select:mcp__chrome-devtools__take_snapshot,mcp__chrome-devtools__click,mcp__chrome-devtools__fill,mcp__chrome-devtools__fill_form,mcp__chrome-devtools__evaluate_script,mcp__chrome-devtools__navigate_page,mcp__chrome-devtools__upload_file,mcp__chrome-devtools__press_key,mcp__chrome-devtools__type_text,mcp__chrome-devtools__handle_dialog`.
Work only on the pages the main session names.

**Close the row yourself (user Q16, 2026-11-29 — the main session only spot-checks):** after
`confirm-check.js` shows a real confirmation (or an "Applied"/"Applied on <today>" listing), in the bot
window: take_snapshot to a file, grep the row block (`uid=… "<row>"`, company 2 lines below), click its
**Mark applied**. For a skip (already applied / non-US / hybrid / Secret+ / not a real application) click
**Mark skipped** and answer the prompt with `handle_dialog` (short reason). The queue list re-renders 2–3 s
after each mark → wait, re-snapshot before the next click; verify with
`(await chrome.storage.local.get("job_queue")).job_queue.find(x=>x.csvRow===N).applied`. Then close the row's
tabs (`close_page`; never ChatGPT, Outlook, the bot window or another row's tab) and press the bot's
**Start** (`button "Start"`). On `question:` / CAPTCHA: Mark skipped "On hold - <Q>", leave the tab open,
press Start, and return the question. Never Mark applied without a seen confirmation.

**Cheap reads** (`evaluate_script` `sourcePath`, `waitForStableDom: false`), all in
`C:\apply-control\scripts\cdp\`: `form-summary.js` (url, empty required fields, panel, CAPTCHA,
buttons), `confirm-check.js` (thank-you page?), Workday: `workday-step.js`, `workday-next.js`
(read its header first). **uids:** `take_snapshot` with `filePath` in the scratchpad the main
session gives you, then grep the file. Prefer one `fill_form` over many `fill` calls.

**Login / sign-up / email code:** create accounts with the profile email; passwords only via the
bot's in-page **Autofill** panel button (never type, read or log one). Verification mail → the
person's Outlook tab, read-only (never send / reply / delete / move). First search Outlook for the
company: an "Application received / Thank you for applying" mail for that company (any title, Avash + Lewis — user Q10,
2026-11-29) = already applied → Mark skipped, `skipped: already applied <company> <date>`. Outlook search can stay scoped to one folder
(e.g. Junk) from an earlier search: click "Search in all folders" before trusting "no results".

**Site skill:** read only the sections of `c:\apply-control\.claude\skills\site-<name>\SKILL.md`
that match what you see.

**Submit** only when the form is complete (auto submit is on for Avash), then `confirm-check.js`.
**CAPTCHA:** no screenshot (`form-summary.js` reports it). Avash (user 2026-11-29): Mark skipped "On hold - CAPTCHA <kind>", LEAVE THE TAB OPEN (the user finishes it),
press Start, return `blocked: CAPTCHA <kind> — tab left open <url>`. Other profiles: stop, return `question:` with the kind and the tab.
**Remote limited to one state** other than the person's own (e.g. California only) → skip (Avash, user 2026-11-29).

**Return** — first line exactly one of:
`applied: <confirmation sentence>` | `blocked: <why + current tab state>` | `question: <question + options>`
then ≤ 5 lines of new site quirks worth adding to the site skill.
