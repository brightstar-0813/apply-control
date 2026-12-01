'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, profileText, MAILBOX, BOTS, CHROME, DANA } = require('./helpers');
const L = require('../lib');
const People = require('../people');

const NY = 'America/New_York';

test('person: the enabled rows of profiles/index.md only, by short name, Chrome name or bot profile id', () => {
  const d = setup();
  try {
    assert.deepEqual(L.person('Avash'), { key: 'avash', id: 'avash-chapagain', ids: ['avash-chapagain'], name: 'Avash', chromeDir: 'Profile 2', sheetTabs: ['Avash-SF'] });
    assert.equal(L.person('dmario-lewis').key, 'lewis');
    assert.equal(L.person(' LEWIS ').chromeDir, 'Profile 1');
    assert.deepEqual(L.registry().people.map((p) => p.key), ['lewis', 'avash']);
    assert.throws(() => L.person('carlos'), /person "carlos" is not enabled: .*"Default" \(Carlos\).*only the user enables/);
    assert.throws(() => L.person('carlos-capulong'), /is not enabled/);
    assert.throws(() => L.person('noel-park'), /is not enabled: profiles\/index\.md has no enabled Chrome profile row/); // a bot profile without a Chrome row
    for (const x of ['', 'tools', 'Profile 3', 'Profile 2', 'nobody', undefined]) assert.throws(() => L.person(x), /unknown person .* enabled: lewis, avash/, String(x));
  } finally { d.cleanup(); }
});

test('person: a newly enabled row works with no code change; one row may carry two bot profiles', () => {
  const d = setup();
  try {
    assert.throws(() => L.person('dana'), /unknown person/);
    assert.throws(() => L.person('dana-quill'), /is not enabled/);
    d.index({ chrome: [...CHROME, DANA] });
    const dana = L.person('dana');
    assert.deepEqual(dana, { key: 'dana', id: 'dana-quill', ids: ['dana-quill', 'dana-quill-de'], name: 'Dana', chromeDir: 'Profile 4', sheetTabs: ['Dana-SF', 'Dana-DE'] });
    assert.deepEqual(L.person('dana-quill-de'), dana); // the second bot profile is the same person, the same files
    assert.equal(L.person('avash').id, 'avash-chapagain');

    // job folders: the sheet tabs, or the "Job folders" row of the profile file (plain folder names only)
    const dl = (...x) => path.join(d.downloads, ...x);
    assert.deepEqual(L.jobDirs(dana), [dl('Dana-SF'), dl('Dana-DE')]); // no profile file yet
    d.profile('dana-quill', { Mailbox: 'dana.quill@outlook.com' });
    assert.deepEqual(L.jobDirs(dana), [dl('Dana-SF'), dl('Dana-DE')]);
    d.profile('dana-quill', { Mailbox: 'dana.quill@outlook.com', 'Job folders': 'Applications-Dana, `Dana-SF`, ..\\Lewis-SF, C:\\Users, .., ?' });
    assert.deepEqual(L.mailSettings(dana).jobFolders.slice(0, 2), ['Applications-Dana', 'Dana-SF']);
    assert.deepEqual(L.jobDirs(dana), [dl('Applications-Dana'), dl('Dana-SF')]);
    d.profile('dana-quill', { Mailbox: 'dana.quill@outlook.com', 'Job folders': '..\\Lewis-SF' });
    assert.deepEqual(L.jobDirs(dana), []); // a row with nothing usable gives no folder, not somebody else's
    assert.deepEqual(L.jobDirs({ sheetTabs: [] }), []);

    // the row is switched off again: the person is gone at once
    d.index({ chrome: [...CHROME, ['`Profile 4`', 'Dana', 'dana-quill, dana-quill-de', 'no']] });
    assert.throws(() => L.person('dana'), /is not enabled/);
  } finally { d.cleanup(); }
});

test('registry: a bad row is refused with its reason and does not take the others with it', () => {
  const d = setup();
  try {
    const row = (...r) => d.index({ chrome: [...CHROME, r] });
    row('`Profile X`', 'Dana', 'dana-quill', 'yes');
    assert.throws(() => L.person('dana'), /cannot be used .* Dir "Profile X" must be/);
    assert.equal(L.person('avash').key, 'avash');
    row('`..\\Profile 1`', 'Dana', 'dana-quill', 'yes');
    assert.throws(() => L.person('dana'), /cannot be used .* Dir/);
    row('`Profile 4`', '42', 'dana-quill', 'yes');
    assert.throws(() => L.person('dana-quill'), /cannot be used .* gives no short name/);
    row('`Profile 4`', 'Dana', 'somebody new', 'yes'); // no id of the bot table
    assert.throws(() => L.person('dana'), /cannot be used .* names no id of the "Bot profile id" table/);
    assert.match(L.registry().problems[0].why, /names no id of the "Bot profile id" table/);
    assert.match(People.lines(People.report()).join('\n'), /^problem \| Dana \| Profile 4 \| .*names no id/m);

    // "Enabled" must start with yes: every other text is a no
    for (const cell of ['', '?', 'no', 'not yet', 'maybe yes', '**Slack read only**', 'y']) {
      row('`Profile 4`', 'Dana', 'dana-quill', cell);
      assert.throws(() => L.person('dana'), /is not enabled/, cell);
    }
    for (const cell of ['yes', 'Yes', '**YES**', '**yes — default**', 'yes (mail only)']) {
      row('`Profile 4`', 'Dana', 'dana-quill', cell);
      assert.equal(L.person('dana').chromeDir, 'Profile 4', cell);
    }

    // a clash drops both rows: the same Chrome profile, the same name or the same bot profile twice
    for (const r of [['`Profile 2`', 'Dana', 'dana-quill', 'yes'], ['`Profile 4`', 'Avash', 'dana-quill', 'yes'], ['`Profile 4`', 'Dana', 'avash-chapagain', 'yes']]) {
      row(...r);
      assert.throws(() => L.person('avash-chapagain'), /cannot be used .* two enabled rows share/, r.join());
      assert.equal(L.person('lewis').key, 'lewis');
    }
  } finally { d.cleanup(); }
});

test('registry: no index file or no table = nobody is enabled', () => {
  const d = setup();
  try {
    d.index('# Profile index\n\n| Bot profile id | Person sheet tab |\n|---|---|\n| avash-chapagain | Avash-SF |\n');
    assert.throws(() => L.person('avash'), /table "Dir \| Chrome name \| Person \| Enabled" is missing, so nobody is enabled/);
    d.index('| Dir | Chrome name | Person | Enabled |\n|---|---|---|---|\n| Profile 2 | Avash | avash-chapagain | yes |\n');
    assert.throws(() => L.person('avash'), /table "Bot profile id .*" is missing, so nobody is enabled/);
    d.index({ bots: BOTS, chrome: [] });
    assert.throws(() => L.person('avash'), /unknown person "avash" - enabled: nobody/);
    assert.throws(() => L.person('avash-chapagain'), /is not enabled/);
    assert.deepEqual(People.lines(People.report())[0], 'nobody is enabled in profiles/index.md');
    fs.rmSync(path.join(d.profiles, 'index.md'));
    assert.throws(() => L.person('avash'), /index\.md is missing: .* so nobody is/);
    assert.throws(() => L.mailPeople(), /is missing/);
  } finally { d.cleanup(); }
});

test('mailPeople: who is ready for a mail run, with the reason when not, and never the mailbox', () => {
  const d = setup();
  try {
    assert.deepEqual(L.mailPeople(), [
      { key: 'lewis', id: 'dmario-lewis', ids: ['dmario-lewis'], name: 'Lewis', chromeDir: 'Profile 1', ready: true, why: '' },
      { key: 'avash', id: 'avash-chapagain', ids: ['avash-chapagain'], name: 'Avash', chromeDir: 'Profile 2', ready: true, why: '' },
    ]);
    d.index({ chrome: [...CHROME, DANA] });
    const dana = () => L.mailPeople().find((x) => x.key === 'dana');
    assert.deepEqual([dana().ready, dana().why], [false, 'the profile file is missing']);
    d.profile('dana-quill', '# Profile\n');
    assert.match(dana().why, /^no "## Mail replies" section/);
    d.profile('dana-quill', { Mailbox: '?' });
    assert.match(dana().why, /Mailbox row .* is not set/);
    d.profile('dana-quill', { Mailbox: "<the person's Outlook address; the signed-in mailbox must equal it>" }); // the template, not filled in
    assert.match(dana().why, /Mailbox row .* is not set/);
    d.profile('dana-quill', { Mailbox: 'Dana.Quill@Gmail.com' });
    assert.match(dana().why, /Gmail.*Outlook on the web only/);
    assert.equal(L.mailSettings(L.person('dana')).app, 'gmail');
    d.profile('dana-quill', { Mailbox: 'dana.quill@hotmail.com' });
    assert.deepEqual([dana().ready, L.mailSettings(L.person('dana')).app], [true, 'outlook']);
    d.profile('dana-quill', { 'Time zone': 'Mars/Phobos' });
    assert.match(dana().why, /unknown time zone/);

    d.profile('dana-quill', { Mailbox: MAILBOX.toUpperCase() }); // a copied profile file: Avash's mailbox twice
    const all = L.mailPeople();
    assert.deepEqual(all.map((x) => [x.key, x.ready]), [['lewis', true], ['avash', false], ['dana', false]]);
    assert.match(all[1].why, /same as in profiles\/dana-quill\.md/);
    assert.match(all[2].why, /same as in profiles\/avash-chapagain\.md/);

    const text = People.lines(People.report()).join('\n') + '\n' + JSON.stringify(People.report());
    assert.match(text, /^lewis \| dmario-lewis \| Profile 1 \| ready$/m);
    assert.match(text, /^avash \| avash-chapagain \| Profile 2 \| NOT ready: the Mailbox row is the same/m);
    assert.match(text, /^not enabled \(the user decides\): Carlos \(Default\)$/m);
    assert.doesNotMatch(text, /@|test\.person/i);
  } finally { d.cleanup(); }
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
