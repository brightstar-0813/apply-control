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
| Reply, Reply all | Toolbar "Quick actions" under the incoming message (menu items) | `menuitem "Reply` |
| Recipient of the reply | Reply form, the "To" well | `generic "To"` with `-A 3` |
| Body of the reply | Reply form | `textbox "Message body` |
| Send | Reply form | `button "Send"` |
| Discard | Reply form | `button "Discard"` |
| "Draft saved at …" | Reply form, some seconds after typing | `Draft saved` |
| A saved draft in its thread | Item "[Draft]", "This message hasn't been sent." | `button "Continue editing"` |
| Attach | Reply form, "Attach file" → "Browse this computer" | `Attach file`, `Browse this computer` |

Never click: "Forward", "Start a reply with …" (suggested replies, right above the Reply menu
item), Accept / Tentative / Decline, "Unsubscribe", "Report", "Block", "Delete", "Archive",
"Move to", "Sweep".

**Keys.** Outlook acts on single keys: Escape discards the open reply, Control+Enter sends it,
Delete and letter keys act on the selected mail (delete, archive, junk). So: never `press_key`
Escape, Delete, Backspace or a combination with Enter; never `submitKey`; and `type_text` only
while a snapshot shows the body text box as `focused`. (The guard of unattended runs denies
those keys.)

## Compose (steps 1 to 4 and 6 checked 2026-11-30, Avash; Reply all, attach, Send not checked)

1. Thread open (`outlook-thread.js` returned it, `lastOurs: false`, no `lastDraft`).
   - Right after `navigate_page` the page can still show the folder: the script answers
     `error: conversation not in this folder list`. Navigate and run it once more.
   - `hidden: n` = the pane counts more items than the script read (seen: a meeting request).
     Snapshot, Grep the sender names and `sent a meeting request`, and reply only when the item
     that was not read is not written by this mailbox.
2. Snapshot, Grep `menuitem "Reply`. Several messages → several toolbars: take the one of the
   newest incoming message (the last in the snapshot that is not ours).
3. `click` Reply (or Reply all). The form opens inside the reading pane. New snapshot: Grep
   `textbox "Message body|generic "To"|textbox "Subject` with `-A 3`.
   - The "To" well must show the sender (and, for Reply all, the people already on the thread);
     the subject is "Re: …". Anything else → card, and leave the form alone.
   - The body text box loads a moment later than the rest: missing → one more snapshot. It is
     empty and `focused`. Outlook adds no signature on these mailboxes, so the reply carries its
     own closing and sign-off.
4. `click` the body text box, then **one** `type_text` with the whole reply, written with real
   line breaks and one blank line between paragraphs. Each line break becomes a new paragraph;
   in a snapshot the box's `value` shows a blank line as two (rendering only). Lines that start
   with a date or hold " - " stay as typed. The quoted history is not shown and stays untouched.
5. Attachment: `click` "Attach file" → "Browse this computer" → `upload_file { uid, filePaths: ["<pdf>"] }`.
   Snapshot: the file name shows in the form. Only the PDFs named in SKILL.md §5.
6. Draft mode: stop here. Snapshot, Grep `Draft saved` ("Draft saved at 5:51 PM"); not there yet
   → write the card first, then snapshot again. Only then go to the next thread: the form closes
   by itself and the draft stays, in the thread as an item "[Draft]" (`outlook-thread.js`:
   that message has `draft: true`, the output `lastDraft: true` and `lastOurs: null`) and in the
   Drafts folder (`…/mail/0/drafts`, `outlook-inbox.js` lists it).
7. Send mode: `click` Send. Run `outlook-thread.js` again: `lastOurs: true` and no `lastDraft`.
   A dialog ("send without subject?", "attachment missing?") → snapshot, read it, decide by its
   text; never press Enter blindly.

## A draft that waits on a card (opening checked 2026-11-30; Send, change, Discard not checked)

- **Send:** open the thread (`url` from `pending`). `outlook-thread.js` must show `lastDraft: true`
  and the draft's `body` must be the text on the card (the card shows the phone number as
  "[phone number on file …]"). Snapshot, Grep `button "Continue editing"`, `click` it: the reply
  form opens with the recipient, the subject and the text, the quoted history now shown below
  it. Check the "To" well again, then Send.
- **Change:** "Continue editing", click into the body, `press_key` "Control+A", type the new text.
  Control+A takes the quoted history too: when the snapshot then shows the quote gone, that is
  fine for a draft (the thread keeps the history); when anything else looks wrong, Discard and
  compose again from step 1.
- **Discard:** the item "[Draft]" has its own "Discard" button next to "Continue editing" (and
  the open form has one too), then the confirmation "Discard" in the page's own dialog. Only for
  a draft this skill wrote (a ledger entry `draft` with that card). A draft the user wrote is
  never touched. Because that button sits one line from "Continue editing", take the uid from a
  fresh Grep each time.

## Booking pages (not checked)

Calendly, Microsoft Bookings, Google appointments: pick the day, then the time (times show in the
zone the page names, read it before choosing), then the form. Only name, mail address and phone
number are typed. Guests, notes, questions with a required mark, sign-in, CAPTCHA, payment →
stop and post a card. After the confirmation page: `ledger.js book`, the alert, and
`navigate_page` back to `https://outlook.live.com/mail/0/`.
