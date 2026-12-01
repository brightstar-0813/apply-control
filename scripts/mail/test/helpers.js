'use strict';
// Temp folders for the mail tests: profiles/ (with index.md, the list of who is enabled), mail/, runs/, a
// Downloads folder with job folders and a stand-in for Chrome's "Local State".
// The BIDBOT_* variables point scripts/mail/*.js at them (read at call time).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAILBOX = 'test.person@outlook.com';
const MAILBOX2 = 'second.person@outlook.com'; // Lewis: one mailbox belongs to one person

function profileText(rows = {}) {
  const v = {
    Mailbox: MAILBOX, 'Time zone': 'America/New_York', 'Interview windows': 'Mon-Fri 10:00-16:00', Notice: '24 h',
    'Reply mode': 'draft-first (10)', 'Daily auto-reply cap': '15', 'Role fit': 'salesforce, apex', 'Outreach resume': '?', 'Sign-off': 'Test Person',
    ...rows,
  };
  return [
    '# Profile: test', '', '| Session setting | Value |', '|---|---|', '| Batch mode | Generate |', '',
    '## Mail replies', '', '| Mail setting | Value |', '|--------------|-------|',
    ...Object.entries(v).map(([k, x]) => `| ${k} | ${x} |`),
    '', 'Shareable facts (the only facts a reply may state):', '- Phone: 555-0100', '- Work mode: ?', '- Employment type (W2 / C2C / 1099): ?',
    '', 'Never in mail: passwords.', '', '## Notes', '| Mailbox | wrong@example.com |', '',
  ].join('\n');
}

// profiles/index.md in the shape of the real one. Dana (two bot profiles, SF and DE) and Noel (no sheet
// tab, no Chrome profile) are made-up people for the cases the two real rows do not cover.
const BOTS = [
  ['dmario-lewis', 'Lewis', 'SF', 'Lewis-SF'],
  ['avash-chapagain', 'Avash', 'SF', 'Avash-SF'],
  ['carlos-capulong', 'Carlos', 'SF', 'Carlos-SF'],
  ['dana-quill', 'Dana', 'SF', 'Dana-SF'],
  ['dana-quill-de', 'Dana', 'DE', 'Dana-DE'],
  ['noel-park', 'Noel', 'SF', '—'],
];
const CHROME = [
  ['`Default`', 'Carlos', 'carlos-capulong', 'no'],
  ['`Profile 1`', 'Lewis', 'dmario-lewis', '**yes**'],
  ['`Profile 2`', 'Avash', 'avash-chapagain', '**yes — default**'],
  ['`Profile 3`', 'Tools', '— (not a bid profile)', '**Slack read only** (alerts + user replies, `slack-chat`)'],
];
const DANA = ['`Profile 4`', 'Dana', 'dana-quill, dana-quill-de', '**yes**'];

function indexText({ bots = BOTS, chrome = CHROME } = {}) {
  return [
    '# Profile index', '', '## People', '',
    '| Bot profile id | Label | Track | Person sheet tab | Session file | Chrome profile |', '|---|---|---|---|---|---|',
    ...bots.map(([id, label, track, tab]) => `| \`${id}\` | ${label} | ${track} | ${tab} | [${id}.md](${id}.md) | ? |`),
    '', '## Chrome profiles on this machine', '', '| Dir | Chrome name | Person | Enabled |', '|-----|-------------|--------|---------|',
    ...chrome.map((r) => `| ${r.join(' | ')} |`), '',
  ].join('\n');
}

function jobFolder(downloads, tab, name, { title, company, link = 'https://example.com/job/1', resume = true, cover = true } = {}) {
  const dir = path.join(downloads, tab, name);
  fs.mkdirSync(dir, { recursive: true });
  if (company) fs.writeFileSync(path.join(dir, 'jd.txt'), `Job Title: ${title}\nCompany: ${company}\nJD Link: ${link}\n\n---\n\nThe job text.\n`);
  if (resume) fs.writeFileSync(path.join(dir, 'Person_Resume.pdf'), '%PDF-1.4');
  if (cover) fs.writeFileSync(path.join(dir, 'Person_Cover Letter.pdf'), '%PDF-1.4');
  return dir;
}

function setup(rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bidbot-mail-'));
  const d = {
    root, profiles: path.join(root, 'profiles'), mail: path.join(root, 'mail'), runs: path.join(root, 'runs'),
    downloads: path.join(root, 'Downloads'), chrome: path.join(root, 'chrome'),
  };
  for (const k of ['profiles', 'mail', 'runs', 'downloads', 'chrome']) fs.mkdirSync(d[k], { recursive: true });
  d.profile = (id, r) => fs.writeFileSync(path.join(d.profiles, id + '.md'), typeof r === 'string' ? r : profileText(r));
  d.index = (opts) => fs.writeFileSync(path.join(d.profiles, 'index.md'), typeof opts === 'string' ? opts : indexText(opts));
  // what Chrome itself says: { '<profile folder>': '<name shown in Chrome>' }
  d.chromeNames = (names) => fs.writeFileSync(path.join(d.chrome, 'Local State'), JSON.stringify({
    profile: { info_cache: Object.fromEntries(Object.entries(names).map(([dir, name]) => [dir, { name }])) },
  }));
  d.profile('avash-chapagain', rows);
  d.profile('dmario-lewis', { ...rows, Mailbox: MAILBOX2 });
  d.index();
  d.chromeNames({ Default: 'Carlos', 'Profile 1': 'Lewis', 'Profile 2': 'Avash', 'Profile 3': 'Tools', 'Profile 4': 'Dana' });
  process.env.BIDBOT_PROFILES_DIR = d.profiles;
  process.env.BIDBOT_MAIL_DIR = d.mail;
  process.env.BIDBOT_RUNS_DIR = d.runs;
  process.env.BIDBOT_DOWNLOADS_DIR = d.downloads;
  process.env.BIDBOT_CHROME_USER_DATA = d.chrome;
  delete process.env.BIDBOT_MAIL_NOW;
  d.cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return d;
}

module.exports = { setup, profileText, indexText, jobFolder, MAILBOX, MAILBOX2, BOTS, CHROME, DANA };
