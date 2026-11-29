# Hand-off brief — finish ONE paused application (subagent)

You were spawned by the main apply session to finish one row in a small context. Token economy
matters: few calls, no inline snapshots, no screenshots except CAPTCHA.

**Rules:** `c:\apply-control\CLAUDE.md` rules 2, 5, 6, 7, 11, 12 apply. Answers come from
`c:\apply-control\profiles/<id>.md` + CLAUDE.md rule 5 standard answers; EEO = the real value,
never Decline / Prefer not to say. Not covered / unclear → stop and return `question:`.
Hybrid / on-site, Secret+ clearance required, non-Salesforce role, LinkedIn → `blocked:`.

**Tools:** chrome-devtools MCP. Load with ToolSearch
`select:mcp__chrome-devtools__take_snapshot,mcp__chrome-devtools__click,mcp__chrome-devtools__fill,mcp__chrome-devtools__fill_form,mcp__chrome-devtools__evaluate_script,mcp__chrome-devtools__navigate_page,mcp__chrome-devtools__upload_file,mcp__chrome-devtools__press_key,mcp__chrome-devtools__type_text,mcp__chrome-devtools__take_screenshot,mcp__chrome-devtools__handle_dialog`.
Work only on the pages the main session names. Never click in the bot window, never Mark
applied, never close tabs.

**Cheap reads** (`evaluate_script` `sourcePath`, `waitForStableDom: false`), all in
`C:\apply-control\scripts\cdp\`: `form-summary.js` (url, empty required fields, panel, CAPTCHA,
buttons), `confirm-check.js` (thank-you page?), Workday: `workday-step.js`, `workday-next.js`
(read its header first). **uids:** `take_snapshot` with `filePath` in the scratchpad the main
session gives you, then grep the file. Prefer one `fill_form` over many `fill` calls.

**Login / sign-up / email code:** create accounts with the profile email; passwords only via the
bot's in-page **Autofill** panel button (never type, read or log one). Verification mail → the
person's Outlook tab, read-only (never send / reply / delete / move). First search Outlook for the
company: an "Application received / Thank you for applying" mail for the same title = already
applied → `blocked: already applied <date>`.

**Site skill:** read only the sections of `c:\apply-control\.claude\skills\site-<name>\SKILL.md`
that match what you see.

**Submit** only when the form is complete (auto submit is on for Avash), then `confirm-check.js`.
**CAPTCHA:** one screenshot, stop, return `question:`.

**Return** — first line exactly one of:
`applied: <confirmation sentence>` | `blocked: <why + current tab state>` | `question: <question + options>`
then ≤ 5 lines of new site quirks worth adding to the site skill.
