#!/usr/bin/env node
'use strict';
// Opens Outlook in a NEW window of the person's own Chrome profile (Avash, Lewis only - CLAUDE.md rule 1).
// A new window matters: a tab opened in the bot's or ChatGPT's window can stall a running batch.
//   node scripts/mail/open-outlook.js <avash|lewis>
// Then: list_pages -> the newest https://outlook.live.com/mail/ page -> scripts/cdp/outlook-whoami.js must
// return the mailbox from the profile file before anything else is done in that page.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const L = require('./lib');

const URL = 'https://outlook.live.com/mail/0/';

function findChrome() {
  const env = process.env;
  const tries = [
    env.BIDBOT_CHROME,
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean);
  return tries.find((f) => fs.existsSync(f));
}

function chromeArgs(p) { return [`--profile-directory=${p.chromeDir}`, '--new-window', URL]; }

// What will be started and printed; throws before anything is opened when the person or the profile is not ready.
function plan(arg) {
  const p = L.person(arg);
  const s = L.mailSettings(p);
  if (!s.mailbox) throw new Error(`profiles/${p.id}.md: the Mailbox row under "## Mail replies" is not set`);
  const exe = findChrome();
  if (!exe) throw new Error('chrome.exe not found (set BIDBOT_CHROME)');
  return {
    exe, args: chromeArgs(p),
    out: { person: p.key, chromeProfile: p.chromeDir, url: URL, mailbox: s.mailbox, next: 'list_pages -> newest outlook.live.com/mail page -> outlook-whoami.js must equal mailbox' },
  };
}

if (require.main === module) {
  try {
    const { exe, args, out } = plan(process.argv[2]);
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    process.stdout.write(JSON.stringify(out) + '\n');
  } catch (e) {
    process.stdout.write('error: ' + e.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { plan, chromeArgs, findChrome, URL };
