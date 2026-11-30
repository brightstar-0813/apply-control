'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, profileText, MAILBOX } = require('./helpers');
const L = require('../lib');

const NY = 'America/New_York';

test('person: the two enabled people only, by key or profile id', () => {
  assert.equal(L.person('Avash').id, 'avash-chapagain');
  assert.equal(L.person('dmario-lewis').key, 'lewis');
  assert.equal(L.person('lewis').chromeDir, 'Profile 1');
  assert.throws(() => L.person('carlos'), /unknown person/);
  assert.throws(() => L.person(''), /unknown person/);
});

test('parseWindows', () => {
  assert.deepEqual(L.parseWindows('Mon-Fri 10:00-16:00'), { days: [1, 2, 3, 4, 5], fromMin: 600, toMin: 960 });
  assert.deepEqual(L.parseWindows('Tuesday - Thursday 9:30 – 12:00'), { days: [2, 3, 4], fromMin: 570, toMin: 720 });
  assert.deepEqual(L.parseWindows('Sat-Mon 10:00-11:00').days, [6, 0, 1]);
  assert.equal(L.parseWindows('whenever'), null);
  assert.equal(L.parseWindows('Mon-Fri 16:00-10:00'), null);
});

test('mailSettings reads only the Mail replies table', () => {
  const d = setup();
  try {
    const s = L.mailSettings(L.person('avash'));
    assert.equal(s.mailbox, MAILBOX); // the "| Mailbox |" row of a later section is ignored
    assert.equal(s.tz, NY);
    assert.deepEqual([s.days, s.fromMin, s.toMin, s.noticeHours], [[1, 2, 3, 4, 5], 600, 960, 24]);
    assert.deepEqual([s.mode, s.trial, s.dailyCap], ['draft-first', 10, 15]);
    assert.deepEqual(s.roleFit, ['salesforce', 'apex']);
    assert.equal(s.outreachResume, ''); // "?" = not set
    assert.equal(s.signOff, 'Test Person');
  } finally { d.cleanup(); }
});

test('mailSettings: reply modes, a missing section and a bad zone', () => {
  const d = setup({ 'Reply mode': '`send`', 'Time zone': 'PT', 'Outreach resume': 'C:\\cv\\Person.pdf' });
  try {
    const p = L.person('avash');
    const s = L.mailSettings(p);
    assert.deepEqual([s.mode, s.trial], ['send', 0]);
    assert.equal(s.outreachResume, 'C:\\cv\\Person.pdf');
    fs.writeFileSync(path.join(d.profiles, p.id + '.md'), profileText({ 'Reply mode': 'draft-first (3)' }));
    assert.deepEqual([L.mailSettings(p).mode, L.mailSettings(p).trial], ['draft-first', 3]);
    fs.writeFileSync(path.join(d.profiles, p.id + '.md'), profileText({ 'Reply mode': 'draft' }));
    assert.equal(L.mailSettings(p).mode, 'draft');
    fs.writeFileSync(path.join(d.profiles, p.id + '.md'), profileText({ 'Time zone': 'Mars/Phobos' }));
    assert.throws(() => L.mailSettings(p), /unknown time zone/);
    fs.writeFileSync(path.join(d.profiles, p.id + '.md'), '# Profile\n\n## Notes\n');
    assert.throws(() => L.mailSettings(p), /no "## Mail replies" section/);
  } finally { d.cleanup(); }
});

test('zonedToUtc and zonedParts across daylight saving', () => {
  assert.equal(new Date(L.zonedToUtc({ y: 2026, m: 12, d: 3, hh: 14 }, NY)).toISOString(), '2026-12-03T19:00:00.000Z'); // EST
  assert.equal(new Date(L.zonedToUtc({ y: 2027, m: 7, d: 7, hh: 10 }, NY)).toISOString(), '2027-07-07T14:00:00.000Z');  // EDT
  assert.equal(new Date(L.zonedToUtc({ y: 2027, m: 3, d: 12, hh: 10 }, NY)).toISOString(), '2027-03-12T15:00:00.000Z'); // Friday before the change
  assert.equal(new Date(L.zonedToUtc({ y: 2027, m: 3, d: 15, hh: 10 }, NY)).toISOString(), '2027-03-15T14:00:00.000Z'); // Monday after
  assert.equal(new Date(L.zonedToUtc({ y: 2026, m: 12, d: 32, hh: 0 }, NY)).toISOString(), '2027-01-01T05:00:00.000Z'); // day overflow
  assert.deepEqual(L.zonedParts(Date.parse('2026-12-03T19:00:00Z'), NY), { y: 2026, m: 12, d: 3, hh: 14, mm: 0, dow: 4 });
  assert.equal(L.zonedParts(Date.parse('2026-12-03T05:00:00Z'), NY).hh, 0); // midnight is 0, not 24
});

test('parseWhen: 24 h and AM / PM forms, in the given zone', () => {
  const want = '2026-12-02T19:00:00.000Z';
  for (const t of ['2026-12-02 14:00', '2026-12-02T14:00', '2026-12-02 2:00 PM', '2026-12-02 2:00pm', '2026-12-02 02:00 p.m.']) {
    assert.equal(new Date(L.parseWhen(t, NY)).toISOString(), want, t);
  }
  assert.equal(new Date(L.parseWhen('2026-12-02 12:15 AM', NY)).toISOString(), '2026-12-02T05:15:00.000Z');
  assert.equal(new Date(L.parseWhen('2026-12-02 11:00', L.resolveTz('PT'))).toISOString(), want);
  assert.throws(() => L.parseWhen('tomorrow 2pm', NY), /must look like/);
  assert.throws(() => L.parseWhen('2026-13-02 14:00', NY), /not a valid/);
});

test('resolveTz, formatting with plain spaces', () => {
  assert.equal(L.resolveTz('est'), NY);
  assert.equal(L.resolveTz('America/Chicago'), 'America/Chicago');
  assert.throws(() => L.resolveTz('XYZ'), /unknown time zone/);
  const ts = Date.parse('2026-12-03T19:00:00Z');
  assert.match(L.fmtWhen(ts, NY), /^Thu, Dec 3, 2026.* 2:00 PM ET$/);
  assert.equal(L.fmtDay(ts, NY), 'Thu, Dec 3');
  assert.equal(L.fmtTime(ts, NY), '2:00 PM');
  assert.equal(L.tzLabel(ts, NY), 'ET');
});

test('parseArgs and inside', () => {
  assert.deepEqual(L.parseArgs(['add', 'avash', '--n', '3', '--class=positive', '--force', '--note', 'a b']), { _: ['add', 'avash'], n: '3', class: 'positive', force: true, note: 'a b' });
  assert.deepEqual(L.parseArgs(['--dry', '--x']), { _: [], dry: true, x: true });
  assert.equal(L.inside(path.join(L.ROOT, 'mail', 'a', 'b.txt'), path.join(L.ROOT, 'mail')), true);
  assert.equal(L.inside(path.join(L.ROOT, 'mail'), path.join(L.ROOT, 'mail')), true);
  assert.equal(L.inside(path.join(L.ROOT, 'mail', '..', 'CLAUDE.md'), path.join(L.ROOT, 'mail')), false);
  assert.equal(L.inside(path.join(L.ROOT, 'mailbox', 'x'), path.join(L.ROOT, 'mail')), false);
});
