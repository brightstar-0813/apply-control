#!/usr/bin/env node
'use strict';
// Mail pre-check: the listing part of a scheduled mail check, done without a model run.
//   node scripts/mail/precheck.js <person> [--dry]     --dry: list and decide only (no skip, no "checked")
// Opens the person's Outlook in a new window of their own Chrome profile (open-outlook.js), confirms the
// signed-in mailbox (scripts/cdp/outlook-whoami.js must return the profile's Mailbox), lists Inbox and Junk
// (scripts/cdp/outlook-inbox.js) into the ledger, skips the routine rows (receipt, code, alert, ours) and the
// rows of learned noise senders (ledger.js learnedNoise), and closes its window.
// Prints one JSON line:
//   { result: 'done',   summary }   nothing left to judge: the check is marked finished ("checked")
//   { result: 'judge',  left, why } rows need a model run in mode "judge" (ledger.js left lists them)
//   { result: 'stop',   why }       the window does not show the person's mailbox: alert, no model run
//   { result: 'error',  why }       pre-check could not run (Chrome, page script): run the full check instead
// Read-only on mail: nothing is clicked or opened in Outlook; the page scripts only read the list.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const L = require('./lib');
const ledger = require('./ledger');
const cdpLib = require('./cdp');
const outlook = require('./open-outlook');

const CDP_DIR = path.join(__dirname, '..', 'cdp');
const MAIL_HOSTS = /^https:\/\/outlook\.(live|office|office365)\.com\/mail\//;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Which rows of a listing a model has to judge. rows: new.json rows; entries: the ledger.
 * routine = bulk-skippable by hint; learned = rows of learned noise senders with no other signal
 * (hint ''), never a row of a thread waiting on a card; judge = the rest.
 */
function decide(rows, entries) {
  const learned = ledger.learnedNoise(entries);
  const out = { routine: [], learned: [], judge: [] };
  for (const r of rows) {
    if (ledger.isRoutine(r)) out.routine.push(r);
    else if (!r.pending && !r.hint && r.addr && learned.has(String(r.addr).toLowerCase())) out.learned.push(r);
    else out.judge.push(r);
  }
  return out;
}

// A ledger command; any failure but "checked" refusing (code 2, rows left) ends the pre-check with an error.
function led(args, now) {
  const r = ledger.run(args, now);
  if (r.code !== 0 && !(r.code === 2 && args[0] === 'checked')) throw new Error('ledger ' + args[0] + ': ' + String(r.out).slice(0, 200));
  return r;
}

function summaryLine(p, rows, d, warnings) {
  const count = (list, h) => list.filter((r) => r.hint === h).length;
  const parts = [['receipts', count(d.routine, 'receipt')], ['alerts', count(d.routine, 'alert')], ['codes', count(d.routine, 'code')], ['own', count(d.routine, 'ours')], ['learned noise', d.learned.length]]
    .filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
  const senders = [...new Set(d.learned.map((r) => r.from || r.addr))].slice(0, 6);
  return `${p.name} mail: ${rows.length} new - nothing to judge (pre-check, no model run)${parts.length ? ': ' + parts.join(', ') : ''}.` +
    (senders.length ? ` Learned noise: ${senders.join(', ')}.` : '') + (warnings.length ? ' ' + warnings.join(' ') : '');
}

async function waitNewOutlook(cdp, before, ms = 45000) {
  const t0 = Date.now();
  let seen = null;
  while (Date.now() - t0 < ms) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const fresh = targetInfos.filter((t) => t.type === 'page' && !before.has(t.targetId));
    const hit = fresh.find((t) => MAIL_HOSTS.test(t.url));
    if (hit) return hit;
    if (fresh.length) seen = fresh[0];
    await sleep(700);
  }
  if (seen) { const e = new Error(`the new window shows ${seen.url.replace(/[?#].*/, '').slice(0, 60)}, not Outlook mail (sign-in page?)`); e.stop = true; e.targetId = seen.targetId; throw e; }
  throw new Error('no new Outlook window appeared');
}

// A fresh window may pass through a sign-in redirect (login.live.com) before it settles on the mail view.
const AT_MAIL = '/^outlook\.(live|office|office365)\.com$|^outlook\.cloud\.microsoft$/.test(location.hostname) && location.pathname.startsWith("/mail") && document.readyState === "complete"';
async function waitMailView(cdp, sid, ms = 45000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(1000)) {
    const r = await cdp.send('Runtime.evaluate', { expression: AT_MAIL, returnByValue: true }, sid, { timeout: 10000 }).catch(() => null);
    if (r && r.result && r.result.value === true) return true;
  }
  return false;
}

async function list(cdp, sid, p, file) {
  const data = await cdpLib.runPageScript(cdp, sid, path.join(CDP_DIR, 'outlook-inbox.js'), 120000);
  if (!data || data.error) throw new Error('outlook-inbox.js: ' + ((data && data.error) || 'no result'));
  fs.writeFileSync(file, JSON.stringify(data));
}

async function gotoFolder(cdp, sid, url, segment) {
  await cdp.send('Page.navigate', { url }, sid);
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const r = await cdp.send('Runtime.evaluate', { expression: 'location.pathname + "|" + document.readyState', returnByValue: true }, sid).catch(() => null);
    const v = r && r.result && String(r.result.value || '');
    if (v && v.includes(segment) && v.endsWith('|complete')) return;
  }
  throw new Error('the Junk folder did not load');
}

async function precheck(who, { now = Date.now(), dry = false } = {}) {
  const p = L.person(who);
  const s = L.mailSettings(p);
  const { exe, args } = outlook.plan(p.key); // throws when the person or the Chrome profile is not ready
  const dir = path.join(L.dirs().mail, p.id);
  fs.mkdirSync(dir, { recursive: true });

  const cdp = await cdpLib.connect();
  let targetId = null, keepOpen = false;
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const before = new Set(targetInfos.map((t) => t.targetId));
    spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
    let t;
    try { t = await waitNewOutlook(cdp, before); } catch (e) { if (e.targetId) { targetId = e.targetId; keepOpen = true; } throw e; }
    targetId = t.targetId;
    const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    // 1. whose mailbox (the script waits up to 20 s for the sign-in data)
    let who2 = null;
    for (let i = 0; i < 3 && !(who2 && who2.mailbox); i++) {
      if (!(await waitMailView(cdp, sid))) { who2 = { error: 'the window did not settle on the Outlook mail view (sign-in page?)' }; continue; }
      who2 = await cdpLib.runPageScript(cdp, sid, path.join(CDP_DIR, 'outlook-whoami.js'), 40000).catch((e) => ({ error: e.message })); // a redirect mid-script destroys its context
    }
    if (!who2 || who2.mailbox !== s.mailbox) {
      keepOpen = true; // the skill's rule: leave such a window open, do nothing else in it
      return { result: 'stop', why: who2 && who2.mailbox ? 'the Outlook window shows another mailbox' : `the Outlook window does not show the person's mailbox (${(who2 && who2.error) || 'no answer'})` };
    }

    // 2. list Inbox and Junk into the ledger
    led(['start', p.key], now);
    await list(cdp, sid, p, path.join(dir, 'inbox.json'));
    const r1 = led(['new', p.key], now);
    await gotoFolder(cdp, sid, outlook.URL.replace(/\/$/, '') + '/junkemail', 'junkemail');
    await list(cdp, sid, p, path.join(dir, 'junk.json'));
    const r2 = led(['new', p.key, '--file', path.join(dir, 'junk.json'), '--append'], now);
    const warnings = [r1.out, r2.out].join('\n').split('\n').filter((l) => /^warning:/.test(l));

    // 3. skip what needs no judgment
    const rows = JSON.parse(fs.readFileSync(path.join(dir, 'new.json'), 'utf8'));
    const d = decide(rows, ledger.read(p));
    if (dry) return { result: 'dry', rows: rows.length, routine: d.routine.length, learned: d.learned.map((r) => r.addr), judge: d.judge.length, warnings, summary: summaryLine(p, rows, d, warnings) };
    if (d.routine.length) led(['skip', p.key, '--hint', ledger.ROUTINE.join(',')], now);
    if (d.learned.length) led(['skip', p.key, '--n', d.learned.map((r) => r.n).join(','), '--class', 'noise', '--note', ledger.LEARNED_NOTE], now);
    const skipped = [d.routine.length && `${d.routine.length} routine`, d.learned.length && `${d.learned.length} learned noise`].filter(Boolean).join(', ');
    fs.writeFileSync(path.join(dir, 'precheck.json'), JSON.stringify({ when: L.fmtWhen(now, s.tz), ts: now, warnings, skipped, left: d.judge.length }));

    if (d.judge.length || warnings.length) {
      return { result: 'judge', left: d.judge.length, why: d.judge.length ? `${d.judge.length} of ${rows.length} new rows to judge` : 'listing warnings', warnings };
    }
    const summary = summaryLine(p, rows, d, warnings);
    const c = led(['checked', p.key, '--note', 'pre-check: nothing to judge'], now);
    if (c.code !== 0) return { result: 'judge', left: 0, why: c.out };
    return { result: 'done', summary, rows: rows.length };
  } finally {
    if (targetId && !keepOpen) await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    cdp.close();
  }
}

if (require.main === module) {
  const who = process.argv[2];
  precheck(who, { dry: process.argv.includes('--dry') })
    .then((r) => { process.stdout.write(JSON.stringify(r) + '\n'); })
    .catch((e) => {
      process.stdout.write(JSON.stringify(e && e.stop ? { result: 'stop', why: e.message } : { result: 'error', why: String((e && e.message) || e).slice(0, 300) }) + '\n');
    })
    .finally(() => setTimeout(() => process.exit(0), 100));
}

module.exports = { precheck, decide, summaryLine };
