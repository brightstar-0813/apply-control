'use strict';
// Temp folders for the mail tests: profiles/, mail/, runs/ and a Downloads folder with job folders.
// The BIDBOT_*_DIR variables point scripts/mail/lib.js at them (read at call time).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAILBOX = 'test.person@outlook.com';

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
  const d = { root, profiles: path.join(root, 'profiles'), mail: path.join(root, 'mail'), runs: path.join(root, 'runs'), downloads: path.join(root, 'Downloads') };
  for (const k of ['profiles', 'mail', 'runs', 'downloads']) fs.mkdirSync(d[k], { recursive: true });
  for (const id of ['avash-chapagain', 'dmario-lewis']) fs.writeFileSync(path.join(d.profiles, id + '.md'), profileText(rows));
  process.env.BIDBOT_PROFILES_DIR = d.profiles;
  process.env.BIDBOT_MAIL_DIR = d.mail;
  process.env.BIDBOT_RUNS_DIR = d.runs;
  process.env.BIDBOT_DOWNLOADS_DIR = d.downloads;
  delete process.env.BIDBOT_MAIL_NOW;
  d.cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return d;
}

module.exports = { setup, profileText, jobFolder, MAILBOX };
