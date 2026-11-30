'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setup, jobFolder, profileText } = require('./helpers');
const L = require('../lib');
const M = require('../match-job');
const O = require('../open-outlook');

test('companyScore: legal suffixes, "&", accents, containment, sender domain', () => {
  assert.equal(M.companyScore('Acme Inc', 'Acme, Inc.'), 1);
  assert.equal(M.companyScore('The Hartford', 'Hartford Inc.'), 1);
  assert.equal(M.companyScore('Johnson & Johnson', 'Johnson and Johnson'), 1);
  assert.equal(M.companyScore('Nestlé', 'NESTLE'), 1);
  assert.equal(M.companyScore('Acme', 'Acme Health Systems'), 0.8);
  assert.equal(M.companyScore('Acme Health Systems LLC', 'Acme'), 0.8);
  assert.equal(M.companyScore('Blue Ridge Health', 'Blue Ridge Medical'), 0.4); // half the words: below the 0.5 cut
  assert.equal(M.companyScore('Initech', 'Acme'), 0);
  assert.equal(M.companyScore('Acme', ''), 0);
  assert.equal(M.companyScore('', 'Slipstream', 'jane@slipstream.com'), 0.7);
  assert.equal(M.companyScore('Talent Team', 'Formativ Group', 'hr@mail.formativ.co'), 0.7);
  assert.equal(M.companyScore('Jane', 'Acme', 'jane@gmail.com'), 0);
});

test('titleScore: share of the wanted words found', () => {
  assert.equal(M.titleScore('Salesforce Developer', 'Senior Salesforce Developer (Remote)'), 1);
  assert.equal(M.titleScore('Salesforce Admin', 'Salesforce Developer'), 0.5);
  assert.equal(M.titleScore('', 'Salesforce Developer'), 0);
});

test('matchJobs: by company, then title, newest first; only the person\'s own folder', () => {
  const d = setup();
  try {
    const tab = path.join(d.downloads, 'Avash-SF');
    const dev = jobFolder(d.downloads, 'Avash-SF', '12_11-20_Acme-Salesforce Developer', { title: 'Salesforce Developer', company: 'Acme Inc', link: 'https://jobs.example.com/12' });
    const arch = jobFolder(d.downloads, 'Avash-SF', '40_11-28_Acme-Salesforce Architect', { title: 'Salesforce Architect', company: 'Acme Inc' });
    const globex = jobFolder(d.downloads, 'Avash-SF', '7_11-21_Globex-Admin', { cover: false }); // no jd.txt: names from the folder
    fs.mkdirSync(path.join(tab, 'notes'));
    fs.writeFileSync(path.join(tab, '3_11-2_Acme-File'), 'a file, not a folder');
    jobFolder(d.downloads, 'Lewis-SF', '5_11-22_Acme-Salesforce Developer', { title: 'Salesforce Developer', company: 'Acme Inc' });
    const avash = L.person('avash');
    const year = new Date().getFullYear();

    let hits = M.matchJobs(avash, { company: 'ACME', title: 'Salesforce Architect' });
    assert.deepEqual(hits.map((h) => [h.row, h.score]), [[40, 1.5], [12, 1.25]]);
    assert.deepEqual(hits[1], {
      folder: dev, row: 12, company: 'Acme Inc', title: 'Salesforce Developer', link: 'https://jobs.example.com/12', date: `${year}-11-20`,
      jd: path.join(dev, 'jd.txt'), resume: path.join(dev, 'Person_Resume.pdf'), cover: path.join(dev, 'Person_Cover Letter.pdf'), score: 1.25,
    });
    hits = M.matchJobs(avash, { company: 'Acme' });
    assert.deepEqual(hits.map((h) => h.folder), [arch, dev]); // same score: the newer folder first
    assert.equal(M.matchJobs(avash, { company: 'Acme' }, 1).length, 1);

    hits = M.matchJobs(avash, { company: 'Globex Corporation' });
    assert.deepEqual([hits.length, hits[0].folder, hits[0].company, hits[0].title, hits[0].jd, hits[0].cover], [1, globex, 'Globex', 'Admin', undefined, undefined]);
    assert.equal(hits[0].resume, path.join(globex, 'Person_Resume.pdf'));
    assert.equal(M.matchJobs(avash, { domain: 'recruiter@globex.com' })[0].score, 0.7);

    assert.deepEqual(M.matchJobs(avash, { company: 'Initech' }), []);
    assert.equal(M.matchJobs(L.person('lewis'), { company: 'Acme' }).length, 1);
    assert.deepEqual(M.matchJobs({ sheetTab: 'Nobody-SF' }, { company: 'Acme' }), []);

    const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'match-job.js'), ...args], { encoding: 'utf8' });
    let r = cli('avash', '--company', 'Acme', '--title', 'Salesforce Developer');
    assert.equal(r.status, 0);
    assert.deepEqual(JSON.parse(r.stdout).matches.map((h) => h.row), [12, 40]);
    assert.match(JSON.parse(cli('avash', '--company', 'Initech').stdout).note, /no job folder/);
    r = cli('avash');
    assert.deepEqual([r.status, r.stdout.trim()], [1, 'error: give --company (and --title / --domain if known)']);
    assert.match(cli('carlos', '--company', 'Acme').stdout, /^error: unknown person/);
  } finally { d.cleanup(); }
});

test('open-outlook: a new window of the person\'s own Chrome profile; nothing opens for anyone else', () => {
  const d = setup();
  const saved = process.env.BIDBOT_CHROME;
  try {
    assert.deepEqual(O.chromeArgs(L.person('avash')), ['--profile-directory=Profile 2', '--new-window', 'https://outlook.live.com/mail/0/']);
    assert.deepEqual(O.chromeArgs(L.person('lewis')), ['--profile-directory=Profile 1', '--new-window', 'https://outlook.live.com/mail/0/']);

    process.env.BIDBOT_CHROME = process.execPath; // any existing file stands in for chrome.exe; plan() starts nothing
    const plan = O.plan('lewis');
    assert.equal(plan.exe, process.execPath);
    assert.deepEqual(plan.args, O.chromeArgs(L.person('lewis')));
    assert.deepEqual([plan.out.person, plan.out.chromeProfile, plan.out.mailbox], ['lewis', 'Profile 1', 'test.person@outlook.com']);

    assert.throws(() => O.plan('carlos'), /unknown person/);
    assert.throws(() => O.plan('Profile 3'), /unknown person/);
    fs.writeFileSync(path.join(d.profiles, 'avash-chapagain.md'), profileText({ Mailbox: '?' }));
    assert.throws(() => O.plan('avash'), /Mailbox row .* is not set/);
    fs.writeFileSync(path.join(d.profiles, 'avash-chapagain.md'), '# Profile\n');
    assert.throws(() => O.plan('avash'), /no "## Mail replies" section/);

    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'open-outlook.js'), 'carlos'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^error: unknown person/);
  } finally {
    if (saved == null) delete process.env.BIDBOT_CHROME; else process.env.BIDBOT_CHROME = saved;
    d.cleanup();
  }
});
