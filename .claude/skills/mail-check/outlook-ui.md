# Outlook on the web: what works (mail-check)

Read the section you need. "Checked" = seen working on the date given; "not checked" = planned
steps that the first supervised run still has to confirm (update this file when it does).

## Reading (checked 2026-11-30, Avash)

- Folders: Inbox `https://outlook.live.com/mail/0/`, Junk `…/mail/0/junkemail`, Sent
  `…/mail/0/sentitems`. A thread: `…/mail/0/<folder>/id/<encoded conversation id>`, from
  `ledger.js url` only.
- The list is virtual: only rows on screen exist. `outlook-inbox.js` scrolls and collects
  (8 days ≈ 390 rows, 36 s, 210 KB → always `filePath`). `outlook-thread.js` scrolls to a row
  that is not near the top and clicks it.
- **Opening a thread marks it read.** Nothing else changes state.
- Pinned mail sits above newer mail; the scripts sort by time, so this does not matter.
- List times carry no zone (the browser's clock). `ledger.js` keeps a 2 h overlap for that.
- Search is not used by this skill. (For other skills: `?q=` in the address does not search;
  type in "Search for email, meetings, files and more." and press Enter; "Search in all folders".)
- A thread from an ATS relay shows the recruiter's name with the relay's address. Look at the
  body and the Reply-to shown in the thread output before calling a sender "no-reply".
- Focused / Other tabs were not present on these mailboxes. If they appear, the listing covers
  the open tab only: say so in the summary with `--alert` and do not run `checked`.

## Finding controls

`take_snapshot { pageId: P, filePath: "C:/apply-control/mail/<id>/snap.txt" }`, then Grep the
file for the control's name to get its `uid` (the uid is valid until the next snapshot). Never
read the whole snapshot.

| Control | Where | Grep for |
|---|---|---|
| Reply, Reply all | Toolbar "Message actions" of the newest incoming message (menu items) | `menuitem "Reply` |
| Body of the reply | Text box of the compose form | `textbox "Message body` |
| Send | Compose form | `button "Send` |
| Discard | Compose form | `button "Discard` |
| Attach | Compose form, "Attach file" → "Browse this computer" | `Attach file`, `Browse this computer` |

Never click: "Forward", "Start a reply with …" (suggested replies), Accept / Tentative /
Decline, "Unsubscribe", "Report", "Block", "Delete", "Archive", "Move to", "Sweep".

## Compose (not checked)

1. Thread open (`outlook-thread.js` returned it, `lastOurs: false`). Snapshot, Grep
   `menuitem "Reply`. Several messages → several toolbars: take the one of the newest incoming
   message (the last in the snapshot that is not ours).
2. `click` Reply (or Reply all). New snapshot: the compose form shows the recipients. They must
   be the sender (and, for Reply all, the people already on the thread). Anything else → Discard
   and post a card.
3. `click` the body text box, then `type_text` the reply. Line breaks: one `type_text` per
   paragraph and `press_key` "Enter" twice between paragraphs. The quoted history stays below
   untouched.
4. Attachment: `click` "Attach file" → "Browse this computer" → `upload_file { uid, filePaths: ["<pdf>"] }`.
   Snapshot: the file name shows in the form. Only the PDFs named in SKILL.md §5.
5. Draft mode: stop here. Outlook saves the draft by itself within a few seconds. Run
   `outlook-thread.js` again: the newest item carries `draft: true`. Then the card.
6. Send mode: `click` Send. Run `outlook-thread.js` again: `lastOurs: true` and no `draft` on the
   newest item. A dialog ("send without subject?", "attachment missing?") → snapshot, read it,
   decide by its text; never press Enter blindly.

## A draft that waits on a card (not checked)

- **Send:** open the thread (`url` from `pending`), check with `outlook-thread.js` that the draft
  is the newest item and its text is the text on the card. Click the draft to open its form if
  it is collapsed, then Send.
- **Change:** click into the body, `press_key` "Control+A", type the new text (the quoted
  history of a reply is outside the editable selection only in some layouts: when Control+A
  takes the quote too, Discard and compose again from step 1).
- **Discard:** the Discard button of the draft's form, then the confirmation "Discard" in the
  page's own dialog. Only for a draft this skill wrote (a ledger entry `draft` with that card).
  A draft the user wrote is never touched.

## Booking pages (not checked)

Calendly, Microsoft Bookings, Google appointments: pick the day, then the time (times show in the
zone the page names, read it before choosing), then the form. Only name, mail address and phone
number are typed. Guests, notes, questions with a required mark, sign-in, CAPTCHA, payment →
stop and post a card. After the confirmation page: `ledger.js book`, the alert, and
`navigate_page` back to `https://outlook.live.com/mail/0/`.
