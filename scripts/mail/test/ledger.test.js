'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, MAILBOX } = require('./helpers');
const ledger = require('../ledger');

const NOW = Date.parse('2026-12-01T15:00:00Z'); // Tuesday 10:00 in New York
const H = 3600e3;
const ID = 'avash-chapagain';

const run = (line, now = NOW) => ledger.run(line, now);
const ok = (line, now) => { const r = run(line, now); assert.equal(r.code, 0, r.out); return r.out; };

function inbox(d, rows, wrap = false) {
  const dir = path.join(d.mail, ID);
  fs.mkdirSync(dir, { recursive: true });
  const body = JSON.stringify({ folder: 'Inbox', rows });
  fs.writeFileSync(path.join(dir, 'inbox.json'), wrap ? 'Script ran on page and returned:\n```json\n' + body + '\n```\n' : body);
}

const row = (i, extra = {}) => ({ key: 'k' + i, conv: 'c' + i, from: 'Sender ' + i, addr: `s${i}@corp.com`, subject: 'Subject ' + i, preview: 'Preview ' + i, time: 'Mon 9:0' + i, when: NOW - i * H, ...extra });

test('new: numbers the rows, drops old and handled ones, and is idempotent', () => {
  const d = setup();
  try {
    inbox(d, [row(1), row(2), row(3), row(4, { when: NOW - 9 * 86400e3 }), { subject: 'no key' }], true);
    let out = ok(['new', 'avash']);
    assert.match(out, /^Inbox: 3 new of 5 listed \(0 already handled, 1 older than .*first run: 7 days back\)/);
    assert.match(out, /\nTo judge \(3\): .*\n1 \| Mon 9:01 \| Sender 1 <s1@corp\.com> \| Subject 1 \| - \| Preview 1/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(d.mail, ID, 'new.json'), 'utf8')).length, 3);

    assert.equal(ok(['skip', 'avash', '--n', '1,3', '--note', 'receipts']), 'ok: 2 skipped (noise 2)');
    assert.equal(ok(['skip', 'avash', '--n', '1,3']), 'ok: 0 skipped'); // already in the ledger: not written twice
    out = ok(['new', 'avash']);
    assert.match(out, /^Inbox: 1 new of 5 listed \(2 already handled/);
    assert.match(out, /\n1 \| Mon 9:02 \| Sender 2/);

    ok(['add', 'avash', '--n', '1', '--class', 'rejection', '--action', 'none', '--company', 'Corp']);
    assert.match(ok(['new', 'avash']), /^Inbox: 0 new of 5 listed \(3 already handled/);
    assert.equal(ledger.read({ id: ID }).filter((e) => e.t === 'mail').length, 3);
  } finally { d.cleanup(); }
});

test('new: routine rows are listed by sender and skipped in bulk; the output stays small', () => {
  const d = setup();
  try {
    const rows = [row(1, { subject: 'Interview availability', preview: 'Are you free this week? | call me' })];
    for (let i = 2; i <= 300; i++) rows.push(row(i, { key: 'k' + i, conv: 'c' + i, addr: 'noreply@glassdoor.com', from: 'Glassdoor Jobs', subject: `Engineer at Corp ${i} and 6 more jobs`, preview: 'x'.repeat(200), when: NOW - i * 60e3 }));
    rows.push(row(301, { addr: 'jobs@ats.example', subject: 'Thank you for applying to Acme', when: NOW - H }));
    rows.push(row(302, { addr: MAILBOX, subject: 'Re: hello', when: NOW - H }));
    inbox(d, rows);
    const out = ok(['new', 'avash']);
    assert.ok(out.length < 2000, `listing is ${out.length} characters`);
    const lines = out.split('\n');
    assert.equal(lines[1], 'To judge (1): n | time | from | subject | hint | preview');
    assert.equal(lines[2], '1 | Mon 9:01 | Sender 1 <s1@corp.com> | Interview availability | look | Are you free this week? / call me');
    assert.equal(lines[3], 'Routine (301), one line per sender: hint | sender | count | rows | first subject');
    assert.equal(lines[4], 'alert | noreply@glassdoor.com | 299 | 2-300 | Engineer at Corp 2 and 6 more jobs');
    assert.deepEqual(lines.slice(5).sort(), [`ours | ${MAILBOX} | 1 | 302 | Re: hello`, 'receipt | jobs@ats.example | 1 | 301 | Thank you for applying to Acme'].sort());

    assert.match(ok(['show', 'avash', '--n', '301']), /^301 \| .* \| Thank you for applying to Acme \| receipt \| /);
    assert.equal(ok(['show', 'avash', '--hint', 'alert']).split('\n').length, 81); // 80 lines and the pointer to the rest
    assert.match(run(['skip', 'avash', '--hint', 'look']).out, /--hint takes only: receipt, code, alert, ours/);
    assert.equal(ok(['skip', 'avash', '--hint', 'receipt,code,alert,ours']), 'ok: 301 skipped (alert 299, receipt 1, ours 1)');
    const entries = ledger.read({ id: ID });
    assert.equal(entries.length, 301);
    assert.deepEqual([entries[0].cls, entries[0].note, entries[300].cls, entries[300].note], ['noise', 'alert', 'ours', 'ours']);
    assert.match(ok(['new', 'avash']), /^Inbox: 1 new of 302 listed \(301 already handled/);
  } finally { d.cleanup(); }
});

test('new: a row of a thread that waits on a card is never routine', () => {
  const d = setup();
  try {
    inbox(d, [row(1, { subject: 'Interview availability' })]);
    ok(['new', 'avash']);
    ok(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'draft', '--mid', 'M4']);
    inbox(d, [row(1, { key: 'k1b', subject: 'Thank you for applying to Acme' })]); // same thread, a newer message
    const out = ok(['new', 'avash']);
    assert.match(out, /To judge \(1\)/);
    assert.match(out, /\| receipt \| .* \| waiting: M4$/);
    assert.equal(ok(['skip', 'avash', '--hint', 'receipt']), 'ok: 0 skipped');
  } finally { d.cleanup(); }
});

test('new: --append keeps the earlier numbers; a script error stops the listing', () => {
  const d = setup();
  try {
    inbox(d, [row(1), row(2)]);
    ok(['new', 'avash']);
    const junk = path.join(d.mail, ID, 'junk.json');
    fs.writeFileSync(junk, JSON.stringify({ folder: 'Junk Email', rows: [row(2), row(5)] }));
    const out = ok(['new', 'avash', '--file', junk, '--append']);
    assert.match(out, /^Junk Email: 1 new of 2 listed \(1 already handled/);
    assert.match(out, /\n3 \| .* \| Sender 5/);
    ok(['add', 'avash', '--n', '3', '--class', 'suspicious', '--action', 'listed']);
    assert.equal(ledger.read({ id: ID }).pop().folder, 'Junk Email');

    fs.writeFileSync(junk, JSON.stringify({ error: 'not an Outlook page' }));
    const r = run(['new', 'avash', '--file', junk]);
    assert.equal(r.code, 2);
    assert.match(r.out, /not an Outlook page/);
  } finally { d.cleanup(); }
});

test('a thread waiting on an M card is marked when a new message arrives in it', () => {
  const d = setup();
  try {
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    ok(['add', 'avash', '--n', '1', '--class', 'needs-user', '--action', 'asked', '--mid', 'M4']);
    inbox(d, [row(1), row(2, { conv: 'c1' })]);
    assert.match(ok(['new', 'avash']), /Sender 2 .*\| waiting: M4/);
  } finally { d.cleanup(); }
});

test('trial: replies stay drafts until the user approved 10, then automatic up to the daily cap', () => {
  const d = setup({ 'Daily auto-reply cap': '3' });
  try {
    inbox(d, Array.from({ length: 20 }, (_, i) => row(i + 1, { when: NOW - 60e3 * (i + 1) })));
    ok(['new', 'avash']);
    assert.equal(JSON.parse(ok(['mode', 'avash'])).mode, 'draft');

    let r = run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'sent', '--via', 'auto']);
    assert.equal(r.code, 2);
    assert.match(r.out, /refused: automatic replies are off \(trial: 0 of 10/);
    assert.equal(ledger.read({ id: ID }).length, 0);

    assert.match(run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'sent']).out, /needs --via/);
    assert.match(run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'sent', '--via', 'approved']).out, /needs the --mid/);
    assert.match(run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'draft']).out, /needs the --mid/);

    for (let i = 1; i <= 10; i++) {
      ok(['add', 'avash', '--n', String(i), '--class', 'positive', '--action', 'draft', '--mid', 'M' + i, '--company', 'Corp ' + i]);
      if (i === 1) assert.deepEqual(JSON.parse(ok(['pending', 'avash'])).map((x) => x.mid), ['M1']);
      ok(['add', 'avash', '--mid', 'M' + i, '--action', 'sent', '--via', 'approved']);
    }
    assert.deepEqual(JSON.parse(ok(['pending', 'avash'])), []);
    const last = ledger.read({ id: ID }).pop();
    assert.deepEqual([last.key, last.cls, last.company, last.via], ['k10', 'positive', 'Corp 10', 'approved']); // carried over from the M10 draft
    let m = JSON.parse(ok(['mode', 'avash']));
    assert.deepEqual([m.mode, m.approved, m.autoToday], ['send', 10, 0]);

    for (let i = 11; i <= 13; i++) ok(['add', 'avash', '--n', String(i), '--class', 'positive', '--action', 'sent', '--via', 'auto']);
    m = JSON.parse(ok(['mode', 'avash']));
    assert.deepEqual([m.mode, m.autoToday], ['draft', 3]);
    assert.match(m.why, /daily cap of 3/);
    r = run(['add', 'avash', '--n', '14', '--class', 'positive', '--action', 'sent', '--via', 'auto']);
    assert.equal(r.code, 2);

    // the cap counts per day in the person's zone: the next morning it is open again
    assert.equal(JSON.parse(ok(['mode', 'avash'], NOW + 24 * H)).mode, 'send');
    // 23:30 New York the same day is still the same day
    assert.equal(JSON.parse(ok(['mode', 'avash'], Date.parse('2026-12-02T04:30:00Z'))).mode, 'draft');
  } finally { d.cleanup(); }
});

test('a discarded draft closes its card and does not count for the trial', () => {
  const d = setup();
  try {
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    ok(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'draft', '--mid', 'M1']);
    ok(['add', 'avash', '--mid', 'M1', '--action', 'discarded']);
    assert.deepEqual(JSON.parse(ok(['pending', 'avash'])), []);
    assert.equal(JSON.parse(ok(['mode', 'avash'])).approved, 0);
    assert.match(ok(['new', 'avash']), /^Inbox: 0 new/); // not listed again
  } finally { d.cleanup(); }
});

test('url / --replaces / checked: thread addresses, a new card for the same thread, no check mark while rows are open', () => {
  const d = setup();
  try {
    inbox(d, [row(1, { conv: 'AQ+k/x=' }), row(2), row(3)]);
    ok(['new', 'avash']);
    const junk = path.join(d.mail, ID, 'junk.json');
    fs.writeFileSync(junk, JSON.stringify({ folder: 'Junk', rows: [row(4)] }));
    assert.match(ok(['new', 'avash', '--file', junk, '--append']), /^Junk: 1 new of 1 listed/);
    const first = 'https://outlook.live.com/mail/0/inbox/id/AQ%2Bk%2Fx%3D';
    assert.equal(ok(['url', 'avash', '--n', '1,4']), `1 | ${first}\n4 | https://outlook.live.com/mail/0/junkemail/id/c4`);
    assert.match(run(['url', 'avash', '--n', '9']).out, /rows not in the last listing: 9/);
    assert.match(run(['url', 'avash']).out, /url needs/);

    ok(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'draft', '--mid', 'M1', '--company', 'Corp']);
    assert.equal(JSON.parse(ok(['pending', 'avash']))[0].url, first);
    assert.equal(ok(['url', 'avash', '--mid', 'M1']), first);

    // the user typed a correction: the new draft gets a new card, the old card is closed
    assert.match(run(['add', 'avash', '--replaces', 'M1', '--mid', 'M1', '--action', 'draft']).out, /two different cards/);
    assert.match(run(['add', 'avash', '--replaces', 'M1', '--mid', 'M4', '--action', 'sent', '--via', 'approved']).out, /--replaces goes with/);
    assert.match(run(['add', 'avash', '--replaces', 'M9', '--mid', 'M4', '--action', 'draft']).out, /no ledger entry carries M9/);
    assert.equal(ok(['add', 'avash', '--replaces', 'M1', '--mid', 'M4', '--action', 'draft', '--note', 'shorter']), 'ok: positive / draft M4');
    assert.deepEqual(JSON.parse(ok(['pending', 'avash'])).map((x) => [x.mid, x.company, x.url, x.note]), [['M4', 'Corp', first, 'shorter']]);
    const closed = ledger.read({ id: ID }).filter((e) => e.mid === 'M1').pop();
    assert.deepEqual([closed.action, closed.note], ['discarded', 'replaced by M4']);
    ok(['add', 'avash', '--mid', 'M4', '--action', 'sent', '--via', 'approved']);
    assert.equal(JSON.parse(ok(['mode', 'avash'])).approved, 1); // one reply, counted once

    // rows 2-4 are in no ledger entry yet: the check is not marked as finished
    const r = run(['checked', 'avash']);
    assert.equal(r.code, 2);
    assert.match(r.out, /^not finished: 3 rows of the last listing are in no ledger entry \(show --n 2-4\)/);
    assert.equal(JSON.parse(ok(['start', 'avash'])).firstRun, true);
    ok(['skip', 'avash', '--n', '2-4', '--class', 'rejection']);
    assert.equal(ok(['checked', 'avash']), 'ok');
  } finally { d.cleanup(); }
});

test('new: warns when the list is filtered, sorted another way or cut short', () => {
  const d = setup();
  try {
    const file = path.join(d.mail, ID, 'inbox.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const write = (meta) => fs.writeFileSync(file, JSON.stringify({ folder: 'Inbox', ...meta, rows: [row(1), row(2)] }));
    write({ sort: 'Sorted: By From', filter: 'Unread', stopped: 'max rows' });
    const lines = ok(['new', 'avash']).split('\n');
    assert.equal(lines[1], 'warning: the list is "Sorted: By From", not sorted by date - rows may be missing');
    assert.equal(lines[2], 'warning: a list filter is on ("Unread") - rows may be missing');
    assert.match(lines[3], /^warning: the listing stopped early \(max rows\) - mail older than Tue, Dec 1, 2026.* was not listed$/);
    assert.match(lines[4], /^To judge \(2\)/);

    write({ sort: 'Sorted: By Date', filter: 'Filter', stopped: 'age' });
    assert.doesNotMatch(ok(['new', 'avash']), /warning/);
    // cut short, but the rows reach back past the start of this check: nothing is missing
    fs.writeFileSync(file, JSON.stringify({ folder: 'Inbox', stopped: 'time', rows: [row(1), row(2, { when: NOW - 8 * 86400e3 })] }));
    assert.doesNotMatch(ok(['new', 'avash']), /warning/);
  } finally { d.cleanup(); }
});

test('profile mode "draft" never sends; "send" sends from the first reply', () => {
  let d = setup({ 'Reply mode': 'draft' });
  try {
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    assert.equal(run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'sent', '--via', 'auto']).code, 2);
  } finally { d.cleanup(); }
  d = setup({ 'Reply mode': 'send' });
  try {
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    ok(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'sent', '--via', 'auto']);
  } finally { d.cleanup(); }
});

test('slot: windows, notice, zone conversion', () => {
  const d = setup();
  try {
    const slot = (...a) => { const r = run(['slot', 'avash', ...a]); return { code: r.code, ...JSON.parse(r.out) }; };
    let s = slot('--time', '2026-12-03 14:00');
    assert.deepEqual([s.code, s.ok, s.utc], [0, true, '2026-12-03T19:00:00.000Z']);
    assert.match(s.when, /^Thu, Dec 3, 2026.* 2:00 PM ET$/);
    assert.equal(slot('--time', '2026-12-03 15:30').ok, true);                       // ends exactly at 16:00
    assert.deepEqual(slot('--time', '2026-12-03 15:30', '--minutes', '60').reasons, ['outside 10:00-16:00 ET']);
    assert.deepEqual(slot('--time', '2026-12-03 16:00').reasons, ['outside 10:00-16:00 ET']);
    assert.deepEqual(slot('--time', '2026-12-03 9:30 AM').reasons, ['outside 10:00-16:00 ET']);
    assert.deepEqual(slot('--time', '2026-12-05 11:00').reasons, ['not an interview day']); // Saturday
    assert.deepEqual(slot('--time', '2026-12-01 15:00').reasons, ['less than 24 h notice']);
    assert.deepEqual(slot('--time', '2026-12-02 10:00').reasons, []);                // exactly 24 h ahead
    assert.deepEqual(slot('--time', '2026-11-30 11:00').reasons, ['in the past']);
    s = slot('--time', '2026-12-03 11:00', '--tz', 'PT');                            // 2 PM Eastern
    assert.deepEqual([s.ok, s.utc], [true, '2026-12-03T19:00:00.000Z']);
    assert.equal(slot('--time', '2026-12-03 2:00 PM', '--tz', 'Pacific').code, 2);   // 5 PM Eastern
    assert.equal(slot('--time', '2027-07-07 10:00').utc, '2027-07-07T14:00:00.000Z'); // summer time
    assert.equal(run(['slot', 'avash', '--time', 'Thursday 2pm']).code, 1);
  } finally { d.cleanup(); }
});

test('book, clash with padding, windows text, cancel', () => {
  const d = setup();
  try {
    const slot = (t) => run(['slot', 'avash', '--time', t]);
    let r = run(['book', 'avash', '--time', '2026-12-03 16:00', '--company', 'Late Corp']);
    assert.equal(r.code, 2);
    assert.equal(JSON.parse(r.out).booked, false);
    assert.match(run(['book', 'avash', '--time', '2026-12-03 14:00']).out, /needs --company/);
    assert.equal(JSON.parse(ok(['book', 'avash', '--time', '2026-12-03 14:00', '--company', 'Acme', '--title', 'SF Dev'])).booked, true);

    assert.equal(slot('2026-12-03 13:00').code, 0); // ends 13:30 = start of the 30 min pad
    assert.equal(slot('2026-12-03 15:00').code, 0);
    for (const t of ['2026-12-03 13:30', '2026-12-03 14:00', '2026-12-03 14:30']) {
      const x = slot(t);
      assert.equal(x.code, 2, t);
      assert.match(JSON.parse(x.out).reasons[0], /^clash with Acme at Thu, Dec 3/);
    }
    assert.equal(run(['book', 'avash', '--time', '2026-12-03 14:30', '--company', 'Beta']).code, 2);

    assert.equal(ok(['windows', 'avash']), [
      'Wed, Dec 2: 10:00 AM - 4:00 PM ET',
      'Thu, Dec 3: 10:00 AM - 1:30 PM, 3:00 PM - 4:00 PM ET',
      'Fri, Dec 4: 10:00 AM - 4:00 PM ET',
    ].join('\n'));
    // Tuesday 13:10: 24 h notice cuts Wednesday to 13:30 onwards; the weekend is skipped
    assert.equal(ok(['windows', 'avash', '--days', '4'], NOW + 3 * H + 10 * 60e3).split('\n').map((l) => l.split(':')[0]).join('|'), 'Wed, Dec 2|Thu, Dec 3|Fri, Dec 4|Mon, Dec 7');
    assert.match(ok(['windows', 'avash'], NOW + 3 * H + 10 * 60e3), /^Wed, Dec 2: 1:30 PM - 4:00 PM ET/);

    assert.match(JSON.parse(ok(['start', 'avash'])).interviews[0], /^Thu, Dec 3, 2026.*2:00 PM ET - Acme$/);
    ok(['book', 'avash', '--time', '2026-12-05 11:00', '--company', 'Weekend Inc', '--force']); // the user said so
    assert.equal(run(['cancel', 'avash', '--time', '2026-12-04 11:00']).code, 2);
    ok(['cancel', 'avash', '--time', '2026-12-03 14:00']);
    assert.equal(slot('2026-12-03 14:00').code, 0);
  } finally { d.cleanup(); }
});

test('start / checked: look-back of a week first, then from the last check; run log lines', () => {
  const d = setup();
  try {
    let s = JSON.parse(ok(['start', 'avash']));
    assert.deepEqual([s.mailbox, s.firstRun, s.reply.mode], [MAILBOX, true, 'draft']);
    assert.match(s.since, /^Tue, Nov 24, 2026/);
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    ok(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'draft', '--mid', 'M2', '--note', 'asks for a call']);
    ok(['checked', 'avash', '--note', '1 draft']);
    s = JSON.parse(ok(['start', 'avash'], NOW + 4 * H));
    assert.equal(s.firstRun, false);
    assert.match(s.since, /^Tue, Dec 1, 2026.* 8:00 AM ET$/); // the check at 10:00 minus 2 h overlap
    assert.deepEqual(s.open, [{ mid: 'M2', action: 'draft', from: 'Sender 1', subject: 'Subject 1' }]);

    inbox(d, [row(1), row(6, { when: NOW - 3 * H }), row(7, { when: NOW + H })]);
    assert.match(ok(['new', 'avash'], NOW + 4 * H), /^Inbox: 1 new of 3 listed \(1 already handled, 1 older than/);

    const log = fs.readFileSync(path.join(d.runs, `2026-12-01-${ID}-mail.md`), 'utf8');
    assert.match(log, /^# Mail log: avash-chapagain, 2026-12-01/);
    assert.match(log, /- 10:00 - positive - draft M2 - Sender 1 <s1@corp\.com> - "Subject 1" - asks for a call/);
    assert.match(log, /- 10:00 - check finished - 1 draft/);
  } finally { d.cleanup(); }
});

test('bad input: unknown command, person, class, row', () => {
  const d = setup();
  try {
    assert.match(run(['frobnicate', 'avash']).out, /^usage:/);
    assert.match(run(['start', 'carlos']).out, /person "carlos" is not enabled/);
    assert.match(run(['start', 'nobody']).out, /unknown person/);
    inbox(d, [row(1)]);
    ok(['new', 'avash']);
    assert.match(run(['add', 'avash', '--n', '1', '--class', 'maybe', '--action', 'none']).out, /--class must be one of/);
    assert.match(run(['add', 'avash', '--n', '1', '--class', 'positive', '--action', 'replied']).out, /--action must be one of/);
    assert.match(run(['add', 'avash', '--n', '9', '--class', 'positive', '--action', 'none']).out, /row 9 is not in the last listing/);
    assert.match(run(['skip', 'avash', '--n', '1,x']).out, /must look like/);
    assert.match(run(['skip', 'avash', '--n', '1-3']).out, /rows not in the last listing: 2, 3/);
    assert.match(run(['add', 'avash', '--mid', 'M77', '--action', 'discarded']).out, /no ledger entry carries M77/);
    assert.equal(ledger.read({ id: ID }).length, 0);
  } finally { d.cleanup(); }
});

test('hint: a guess from subject and preview', () => {
  const s = { mailbox: MAILBOX };
  const h = (subject, preview = '', addr = 'x@corp.com') => ledger.hint({ subject, preview, addr }, s);
  assert.equal(h('Your verification code', '123456 is your code'), 'code');
  assert.equal(h('Update on your application', 'Unfortunately we have decided to move forward with other candidates'), 'reject');
  assert.equal(h('Interview availability', 'Are you free this week?'), 'look');
  assert.equal(h('Thank you for applying to Acme'), 'receipt');
  assert.equal(h('Avash, we have received your resume', 'If your qualifications match, we will contact you'), 'receipt');
  assert.equal(h('We received your resume - next steps', 'Pick a time for a call'), 'look');
  assert.equal(h('12 new jobs for you'), 'alert');
  // a job board's alert address is an alert whatever the text says; an ATS relay address is not
  assert.equal(h('Lead Engineer role at Corp: you would be a great fit', 'Schedule an interview today', 'noreply@glassdoor.com'), 'alert');
  assert.equal(h('JOB SEARCH: Exciting new roles for you!', 'your resume', 'corp-123@alert.refer.io'), 'alert');
  assert.equal(h('New job opportunities at Corp Career Site', 'matching your resume', 'sender@workflow.mail.example'), 'alert');
  assert.equal(h('Next Steps: 30-minute phone interview', 'Hi', 'recruiting+abc@mail.paylocity.com'), 'look');
  assert.equal(h('New roles and next steps for your interview', '', 'jane@corp.com'), 'look');
  // "Thank you for your interest" also opens rejections, requests and outreach: the subject or a person's
  // introduction keeps such mail out of the routine pile
  assert.equal(h('Update on Your Corp Application', 'Thank you for your interest in the position'), 'look');
  assert.equal(h('Additional Information Needed for the Position of 26-1 - Engineer', 'Thank you for your interest in a career with Corp'), 'look');
  assert.equal(h('Thank you for Applying! What’s Next? for Engineer / R1', 'We are pleased to learn that you are interested'), 'look');
  assert.equal(h('Corp Senior Developer Application', 'Hi, my name is Jo and I am a recruiter with Corp. Thank you for applying'), 'look');
  assert.equal(h('Application received', 'Thank you for applying. We will be in touch'), 'receipt');
  assert.equal(h('Re: hello', 'my reply', MAILBOX), 'ours');
  assert.equal(h('Hello'), '');
});

test('fact: a user answer becomes one bullet under Shareable facts; the settings table is never touched', () => {
  const d = setup();
  try {
    const L = require('../lib');
    const file = path.join(d.profiles, ID + '.md');
    const facts = () => { const t = fs.readFileSync(file, 'utf8'); return t.slice(t.indexOf('Shareable facts'), t.indexOf('Never in mail')).trim().split('\n').slice(1); };
    const before = L.mailSettings(L.person('avash'));

    assert.equal(ok(['fact', 'avash', '--mid', 'M3', '--text', 'Work mode: remote only']), 'ok: - Work mode: remote only (user, M3, 2026-12-01)');
    assert.deepEqual(facts(), ['- Phone: 555-0100', '- Work mode: remote only (user, M3, 2026-12-01)', '- Employment type (W2 / C2C / 1099): ?']); // "?" replaced in place
    ok(['fact', 'avash', '--mid', 'M4', '--text', 'Employment type: W2 or C2C']);
    assert.equal(facts()[2], '- Employment type: W2 or C2C (user, M4, 2026-12-01)'); // label matched without the bracket part
    ok(['fact', 'avash', '--mid', 'M5', '--text', 'Phone: 555-0199']);
    assert.deepEqual(facts().slice(0, 1).concat(facts().slice(3)), ['- Phone: 555-0100', '- Phone: 555-0199 (user, M5, 2026-12-01)']); // a set value is kept, the new one added
    assert.equal(ok(['fact', 'avash', '--mid', 'M5', '--text', 'Phone: 555-0199']), 'ok: already on file');
    assert.equal(facts().length, 4);

    // text shaped like a table row or a heading stays one harmless bullet
    const note = path.join(d.mail, ID, 'fact.txt');
    fs.mkdirSync(path.dirname(note), { recursive: true });
    fs.writeFileSync(note, '| Reply mode | send |\n## Mail replies\n| Mailbox | evil@example.com |');
    ok(['fact', 'avash', '--mid', 'M6', '--file', note]);
    assert.equal(facts()[4], '- Reply mode send ## Mail replies Mailbox evil@example.com (user, M6, 2026-12-01)');
    assert.deepEqual(L.mailSettings(L.person('avash')), before);
    assert.match(fs.readFileSync(file, 'utf8'), /\n\nNever in mail: passwords\.\n\n## Notes\n/); // the rest of the file is as it was

    assert.match(run(['fact', 'avash', '--text', 'Work mode: remote']).out, /needs --mid/);
    assert.match(run(['fact', 'avash', '--mid', 'Q3', '--text', 'x']).out, /needs --mid/);
    assert.match(run(['fact', 'avash', '--mid', 'M7', '--text', ' - | ']).out, /needs --text/);
    assert.match(fs.readFileSync(path.join(d.runs, `2026-12-01-${ID}-mail.md`), 'utf8'), /- 10:00 - fact saved \(M3\): Work mode: remote only/);

    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/Shareable facts[^\n]*/, 'Facts:'));
    assert.match(run(['fact', 'avash', '--mid', 'M8', '--text', 'x: y']).out, /no "Shareable facts" list/);
  } finally { d.cleanup(); }
});

test('pre-check: learned noise senders, decide() and "left" for mode judge', () => {
  const { decide } = require('../precheck');
  const d = setup();
  try {
    // earlier runs: a model judged noise@spam.example noise twice; mixed@corp.example once noise, once positive;
    // bulk skips by hint and the pre-check's own skips are no judgment
    inbox(d, [row(1, { addr: 'noise@spam.example' }), row(2, { addr: 'mixed@corp.example' }), row(3, { addr: 'noreply@glassdoor.com', subject: 'New jobs for you' })]);
    ok(['new', 'avash'], NOW - 30 * H);
    ok(['skip', 'avash', '--n', '1,2', '--class', 'noise'], NOW - 30 * H);
    ok(['skip', 'avash', '--hint', 'alert'], NOW - 30 * H);
    assert.deepEqual([...ledger.learnedNoise(ledger.read({ id: ID }))], []); // once is not enough
    inbox(d, [row(4, { addr: 'noise@spam.example' }), row(5, { addr: 'mixed@corp.example' }), row(6, { addr: 'noreply@glassdoor.com', subject: 'New jobs for you' })]);
    ok(['new', 'avash'], NOW - 20 * H);
    ok(['skip', 'avash', '--n', '1', '--class', 'noise'], NOW - 20 * H);
    ok(['add', 'avash', '--n', '2', '--class', 'positive', '--action', 'none'], NOW - 20 * H);
    ok(['skip', 'avash', '--hint', 'alert'], NOW - 20 * H);
    assert.deepEqual([...ledger.learnedNoise(ledger.read({ id: ID }))], ['noise@spam.example']);

    // this run: learned sender (no hint) is skipped; the same sender with an interview subject is judged
    inbox(d, [
      row(7, { addr: 'Noise@spam.example' }), row(8, { addr: 'noise@spam.example', subject: 'Interview next steps' }),
      row(9, { addr: 'mixed@corp.example' }), row(10, { addr: 'noreply@glassdoor.com', subject: 'New jobs for you' }),
    ]);
    ok(['new', 'avash']);
    const rows = JSON.parse(fs.readFileSync(path.join(d.mail, ID, 'new.json'), 'utf8'));
    const got = decide(rows, ledger.read({ id: ID }));
    assert.deepEqual([got.routine.map((r) => r.key), got.learned.map((r) => r.key), got.judge.map((r) => r.key)], [['k10'], ['k7'], ['k8', 'k9']]);
    ok(['skip', 'avash', '--hint', 'alert']);
    ok(['skip', 'avash', '--n', String(got.learned[0].n), '--class', 'noise', '--note', ledger.LEARNED_NOTE]);
    fs.writeFileSync(path.join(d.mail, ID, 'precheck.json'), JSON.stringify({ when: 'Tue 10:00', warnings: [], skipped: '1 routine, 1 learned noise' }));
    const out = ok(['left', 'avash']);
    assert.match(out, /^Left from the pre-check listing \(Tue 10:00\): 2 rows \(already skipped: 1 routine, 1 learned noise\)\nTo judge \(2\)/);
    assert.match(out, /Interview next steps/);
    assert.doesNotMatch(out, /Sender 7|glassdoor/);
    // a learned skip does not count as another judgment
    assert.equal(run(['checked', 'avash']).code, 2);
  } finally { d.cleanup(); }
});
