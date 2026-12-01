#!/usr/bin/env node
'use strict';
// Opens Outlook in a NEW window of the person's own Chrome profile. Who that may be comes from the enabled
// rows of profiles/index.md (CLAUDE.md rule 1), never from this file.
// A new window matters: a tab opened in the bot's or ChatGPT's window can stall a running batch.
//   node scripts/mail/open-outlook.js <person>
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

// Chrome's own list of profiles: { '<dir>': '<name shown in Chrome>' }.
function chromeProfiles() {
  const root = process.env.BIDBOT_CHROME_USER_DATA
    || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data'));
  if (!root) throw new Error('Chrome user data folder not found (set BIDBOT_CHROME_USER_DATA)');
  let cache;
  try { cache = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')).profile.info_cache; } catch { cache = null; }
  if (!cache || typeof cache !== 'object') throw new Error(`cannot read Chrome's profile list (${path.join(root, 'Local State')})`);
  const out = {};
  for (const [dir, info] of Object.entries(cache)) out[dir] = String((info && info.name) || '');
  return out;
}

// profiles/index.md must agree with Chrome itself. "--profile-directory" with a folder Chrome does not
// know CREATES a new, empty profile, and a row with the wrong folder would open somebody else's profile.
function checkChromeProfile(p) {
  const known = chromeProfiles();
  if (!(p.chromeDir in known)) throw new Error(`Chrome has no profile folder "${p.chromeDir}" (profiles/index.md, row ${p.name}) - nothing opened`);
  if (L.slug(known[p.chromeDir]) !== p.key) {
    throw new Error(`Chrome calls profile folder "${p.chromeDir}" "${known[p.chromeDir]}", profiles/index.md calls it "${p.name}": correct the row - nothing opened`);
  }
}

// What will be started and printed; throws before anything is opened when the person or the profile is not ready.
function plan(arg) {
  const p = L.person(arg);
  const state = L.mailPeople().find((x) => x.key === p.key);
  if (!state.ready) throw new Error(`profiles/${p.id}.md: ${state.why} - nothing opened`);
  checkChromeProfile(p);
  const exe = findChrome();
  if (!exe) throw new Error('chrome.exe not found (set BIDBOT_CHROME)');
  return {
    exe, args: chromeArgs(p),
    out: { person: p.key, id: p.id, name: p.name, chromeProfile: p.chromeDir, url: URL, mailbox: L.mailSettings(p).mailbox, next: 'list_pages -> newest outlook.live.com/mail page -> outlook-whoami.js must equal mailbox' },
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

module.exports = { plan, chromeArgs, findChrome, chromeProfiles, URL };
