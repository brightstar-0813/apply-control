# Profile: <bot profile id, e.g. dmario-lewis>

Copy to `profiles/<bot-profile-id>.md`. Person data (name, contact, location, work
authorization, sponsorship, EEO, track, sheet tab, master resume) is **not** stored here —
it comes from the bot (`C:\first-step-of-income\bid-bot\people\` / `profiles.js` built-ins, or the custom copy in
that Chrome profile). The agent reads it live at bind time. No passwords or tokens here.

| Session setting | Value |
|-----------------|-------|
| Bot profile id | see `profiles/index.md` |
| Chrome profile (name in Chrome's profile menu) | |
| AI engine | Codex (default, user 2026-11-29) / ChatGPT / Claude |
| Jobs source | Google Sheet / CSV |
| Jobs sheet URL | |
| Capture tab | e.g. `US-SF-Jobs` |
| Default source filter | Dice / Greenhouse / … / All |
| Queue pre-approved? | no (ask each run) / yes for filter X |
| Allow auto submit | off / on |
| Batch mode | Generate / Generate + Apply |
| Max applications per session | 25 |
| Sites signed in on this profile | dice, indeed, … (never LinkedIn) |

## Notes
- Sites to skip:
- Overrides vs the bot profile (only if the user said so):

## Standard application answers (user, 2026-11-15)
- Available to start: **Immediately** (date fields → today's date).
- Desired salary: if the job posts a range → **the lowest value** of that range (both ends of a "range" field = that value).
  No posted range → **$150,000/year** (convert if the form asks: ≈ $72/hour, $12,500/month).
- "Have you applied here before?" → **No**. "Worked here before?" → **No**.
- "How did you hear about us?" → any option (e.g. Online Job Board / Job board).
- SMS / text consent → **No** (never affects consideration).

## Mail replies
Read by skill `mail-check` and `scripts/mail/lib.js` (`?` = not set). Keep the row names as they are.
With this section and an enabled row in `profiles/index.md` the person is a mail person
(`node scripts/mail/people.js` must say `ready`; skill `mail-check`, "Adding a person").

| Mail setting | Value |
|--------------|-------|
| Mailbox | <the person's Outlook address (Outlook on the web only, no Gmail); the signed-in mailbox must equal it> |
| Job folders | ? |
| Time zone | America/New_York |
| Interview windows | Mon-Fri 10:00-16:00 |
| Notice | 24 h |
| Reply mode | draft-first (10) |
| Daily auto-reply cap | 15 |
| Role fit | <keywords of the person's track, comma-separated> |
| Outreach resume | ? |
| Sign-off | <name as signed> |

Reply mode: `draft-first (10)` = the first 10 replies are Outlook drafts the user approves, then
positive replies send automatically; `draft` = always ask; `send` = always send.
Job folders: folder names under Downloads where this person's job folders are, comma-separated;
`?` = the person's sheet tab(s) from `profiles/index.md`.

Shareable facts (the only facts a reply may state; anything else → ask `M<n>`; `ledger.js fact` adds the answer here):
- Phone:
- Location:
- LinkedIn:
- Work authorization:
- Start: immediately
- Pay: lowest value of the posted range; no range → $150,000/year (≈ $72/hour)
- Work mode: ?
- Employment type (W2 / C2C / 1099): ?

Never in mail: passwords, SSN, date of birth, ID documents, bank details, EEO values.
