#!/usr/bin/env node
'use strict';
// Mail ledger for the mail-check skill: which mails were already handled, whether a reply may be sent
// or must stay a draft (trial count, daily cap) and whether an interview time is free. Counting and
// time arithmetic live here so they are code, not model memory.
// Data: mail/<profile id>/ledger.jsonl (gitignored). Every change also adds a readable line to
// runs/<date>-<profile id>-mail.md, which the dashboard's Runs tab lists.
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib');

const CLASSES = ['positive', 'interview', 'needs-user', 'rejection', 'off-track', 'suspicious', 'noise', 'ours', 'other'];
const ACTIONS = ['sent', 'draft', 'asked', 'none', 'listed', 'skipped', 'discarded'];
const LOOKBACK_FIRST_MS = 7 * 86400e3; // first check: one week back
const OVERLAP_MS = 2 * 3600e3;         // later checks re-list 2 h before the last one; the ledger drops repeats
const PAD_MS = 30 * 60e3;              // free time kept around a booked interview
const HALF_HOUR = 30 * 60e3;

const USAGE = `usage: node scripts/mail/ledger.js <command> <person> [options]
  start                                   mailbox, now, since, reply mode, open M<n> items, booked interviews
  new [--file f] [--append] [--folder name]        rows of mail/<id>/inbox.json not handled yet, numbered (-> mail/<id>/new.json):
                                          rows to judge in full, routine rows (receipt, code, alert, ours) one line per sender
  left                                    rows of the last listing still in no ledger entry (after the pre-check)
  show (--n 1,2,5-9 | --hint alert)       full lines of rows of the last listing
  url (--n 1,2,5-9 | --mid M3)            the Outlook address that opens the thread (for navigate_page)
  skip (--n 1,2,5-9 | --hint receipt,code,alert,ours) [--class noise] [--note t]      rows not opened
  add (--n N | --key K | --mid M3) --class C --action A [--via approved|auto] [--mid M3] [--company c] [--title t] [--note t]
  add --replaces M3 --mid M7 --action draft|asked [...]      a new card for the thread of M3 (M3 is closed)
  mode                                    draft | send, with the counts behind it
  pending                                 drafts and questions still waiting for the user's answer
  slot --time "2026-12-02 14:00" [--tz ET] [--minutes 30]      inside the windows, enough notice, no clash?
  book --time ... [--tz ET] [--minutes 30] --company c [--title t] [--n N | --mid M3] [--force]
  cancel --time ... [--tz ET]             remove a booked interview
  windows [--days 3]                      free interview windows to offer, as text
  checked [--note t]                      marks the check as finished (refused while listed rows are in no ledger entry)
  fact --mid M3 (--text "Work mode: remote only" | --file f)    a fact the user gave: into the profile's Shareable facts
classes: ${CLASSES.join(', ')}
actions: ${ACTIONS.join(', ')}`;

const pad = (n) => String(n).padStart(2, '0');
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const fileOf = (p, name) => path.join(L.dirs().mail, p.id, name);

function read(p) {
  let text = '';
  try { text = fs.readFileSync(fileOf(p, 'ledger.jsonl'), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a damaged line is skipped, not fatal */ }
  }
  return out;
}

function append(p, entry) {
  const f = fileOf(p, 'ledger.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(entry) + '\n');
  return entry;
}

function logLine(p, s, text, now) {
  const z = L.zonedParts(now, s.tz);
  const day = `${z.y}-${pad(z.m)}-${pad(z.d)}`;
  const f = path.join(L.dirs().runs, `${day}-${p.id}-mail.md`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (!fs.existsSync(f)) fs.writeFileSync(f, `# Mail log: ${p.id}, ${day}\n\nWritten by scripts/mail/ledger.js (skill mail-check). Times: ${s.tz}.\n\n`);
  fs.appendFileSync(f, `- ${pad(z.hh)}:${pad(z.mm)} - ${text}\n`);
}

function sinceOf(entries, now) {
  const last = entries.filter((e) => e.t === 'check').pop();
  return last ? { since: last.ts - OVERLAP_MS, first: false } : { since: now - LOOKBACK_FIRST_MS, first: true };
}

// Drafts and questions whose M<n> card has no later outcome yet.
function openItems(entries) {
  const byMid = new Map();
  for (const e of entries) if (e.t === 'mail' && e.mid) byMid.set(e.mid, e);
  return [...byMid.values()].filter((e) => e.action === 'draft' || e.action === 'asked');
}

const dayKey = (ts, tz) => { const z = L.zonedParts(ts, tz); return `${z.y}-${pad(z.m)}-${pad(z.d)}`; };

// draft = leave the reply as an Outlook draft and ask; send = send it.
function replyMode(s, entries, now) {
  const sent = entries.filter((e) => e.t === 'mail' && e.action === 'sent');
  const approved = sent.filter((e) => e.via === 'approved').length;
  const today = dayKey(now, s.tz);
  const autoToday = sent.filter((e) => e.via === 'auto' && dayKey(e.ts, s.tz) === today).length;
  const base = { approved, trial: s.trial, autoToday, dailyCap: s.dailyCap };
  if (s.mode === 'draft') return { mode: 'draft', why: 'profile says draft', ...base };
  if (s.mode === 'draft-first' && approved < s.trial) return { mode: 'draft', why: `trial: ${approved} of ${s.trial} replies approved by the user so far`, ...base };
  if (autoToday >= s.dailyCap) return { mode: 'draft', why: `daily cap of ${s.dailyCap} automatic replies reached`, ...base };
  return { mode: 'send', why: 'trial done, under the daily cap', ...base };
}

// A guess from subject + preview, only to order the list. The class is decided by reading.
const RECEIPT = /thank(s| you) for (applying|your application|your interest)|application (was |has been |is )?(received|submitted|complete)|application for .{3,120} sent\b|received your (application|resume)|thank you for your (recent )?submission|taking the time to apply|successfully applied|you applied/i;

// Alert addresses of job boards and newsletters: nobody reads a reply sent there. Named senders only:
// employer mail also comes from "noreply@" and "mail." addresses (ATS relays), so no pattern that broad.
const BULK = /^(noreply@glassdoor\.com|phil@ziprecruiter\.com|hi@himalayas\.app|noreply@builtin\.com)$|@(match\.jobgether\.com|my\.theladders\.com|redditmail\.com|mg\.monster\.com|m\.weworkremotely\.com|mg\.flexjobs\.com|mail\.salesforce\.com|us\.greenhouse-jobs\.com)$|[@.]salesforceben\.com$|@alerts?\.|newsletter/i;
const ALERT_SUBJECT = /\bjob alert|^new job opportunit|\bnew (jobs?|openings|matches|roles)\b|\bjob matches\b|\bjobs? (for|matching) you\b|recommended (jobs|for you)|talent community|\band \d+ more jobs?\b|newsletter|webinar|\bdigest\b/i;
const ASKS = /interview|next steps?|what['’]?s next|schedul|assessment|questionnaire|additional information|(information|action) (needed|required)/i; // in a subject: something is asked of the person
const ROUTINE = ['receipt', 'code', 'alert', 'ours']; // listed by sender only, skipped in bulk

function hint(row, s) {
  const subject = String(row.subject || '');
  const t = `${subject} ${row.preview || ''}`;
  const addr = String(row.addr || '').toLowerCase();
  if (s && s.mailbox && addr === s.mailbox) return 'ours';
  if (/verification code|security code|one[- ]time (pass|code)|verify your (e-?mail|account)|confirm your (e-?mail|account)|reset your password|password reset|sign[- ]in (code|link)|activate your account/i.test(t)) return 'code';
  if (BULK.test(addr)) return 'alert';
  if (addr === 'applyonline@dice.com') return 'receipt'; // Dice's "Application for <title> sent" copies
  if (/unfortunately|not (be )?(moving|proceeding) forward|other candidates|another candidate|not (been )?selected|decided not\b|not to (move|proceed) forward|after careful (review|consideration)|pursue other|will not be (moving|proceeding)|won['’]t be moving|position has been filled|we regret|no longer (under consideration|being considered)/i.test(t)) return 'reject';
  // a receipt by its subject stays a receipt, whatever its text says about next steps
  if (RECEIPT.test(subject) && !ASKS.test(subject)) return 'receipt';
  if (ALERT_SUBJECT.test(subject) && !ASKS.test(subject) && !/\boffer\b/i.test(subject)) return 'alert';
  // a subject that announces a change or something to do, or a person introducing themselves, is never
  // routine: "Thank you for your interest" also opens rejections, requests for more data and outreach
  if (ASKS.test(subject) || /\bupdate\b|\binvit(e|ed|ation)\b|follow(ing)?[- ]?up|\breminder\b/i.test(subject)) return 'look';
  if (/\bmy name is\b|\brecruiter (with|at|from|for)\b|\breaching out\b|came across your (profile|resume)/i.test(t)) return 'look';
  if (/interview|availab|schedul|next steps?|phone screen|quick call|\ba call\b|\bchat\b|assessment|questionnaire|\boffer\b|your resume|are you (still )?interested|\brate\b|\bw2\b|\bc2c\b/i.test(t)) return 'look';
  if (RECEIPT.test(t)) return 'receipt';
  if (/job alert|new jobs?\b|jobs? (for|matching) you|recommended (jobs|for you)|jobs you may|digest|newsletter|webinar|unsubscribe|% off|sale ends/i.test(t)) return 'alert';
  return '';
}

function interviews(entries) {
  const cancelled = new Set(entries.filter((e) => e.t === 'interview-cancel').map((e) => e.startUtc));
  return entries.filter((e) => e.t === 'interview' && !cancelled.has(e.startUtc));
}

function checkSlot(s, entries, startUtc, minutes, now) {
  const reasons = [];
  const z = L.zonedParts(startUtc, s.tz);
  const startMin = z.hh * 60 + z.mm;
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  if (!s.days.includes(z.dow)) reasons.push('not an interview day');
  if (startMin < s.fromMin || startMin + minutes > s.toMin) reasons.push(`outside ${hhmm(s.fromMin)}-${hhmm(s.toMin)} ${L.tzLabel(startUtc, s.tz)}`);
  if (startUtc - now < s.noticeHours * 3600e3) reasons.push(startUtc <= now ? 'in the past' : `less than ${s.noticeHours} h notice`);
  const end = startUtc + minutes * 60e3;
  const clash = interviews(entries).find((b) => startUtc < b.startUtc + (b.minutes || 30) * 60e3 + PAD_MS && end > b.startUtc - PAD_MS);
  if (clash) reasons.push(`clash with ${clash.company || 'another interview'} at ${L.fmtWhen(clash.startUtc, s.tz)}`);
  return { ok: !reasons.length, reasons, when: L.fmtWhen(startUtc, s.tz), minutes, utc: new Date(startUtc).toISOString() };
}

// The next `days` interview days with their free ranges (window minus notice minus booked interviews).
function freeWindows(s, entries, now, days) {
  const out = [];
  const z = L.zonedParts(now, s.tz);
  const booked = interviews(entries);
  const earliest = Math.ceil((now + s.noticeHours * 3600e3) / HALF_HOUR) * HALF_HOUR;
  for (let i = 0; out.length < days && i < 28; i++) {
    const noon = L.zonedToUtc({ y: z.y, m: z.m, d: z.d + i, hh: 12 }, s.tz);
    const dz = L.zonedParts(noon, s.tz);
    if (!s.days.includes(dz.dow)) continue;
    const at = (min) => L.zonedToUtc({ y: dz.y, m: dz.m, d: dz.d, hh: Math.floor(min / 60), mm: min % 60 }, s.tz);
    let ranges = [[Math.max(at(s.fromMin), earliest), at(s.toMin)]];
    for (const b of booked) {
      const b0 = b.startUtc - PAD_MS, b1 = b.startUtc + (b.minutes || 30) * 60e3 + PAD_MS;
      ranges = ranges.flatMap(([a0, a1]) => (b1 <= a0 || b0 >= a1 ? [[a0, a1]] : [[a0, b0], [b1, a1]]));
    }
    ranges = ranges.filter(([a0, a1]) => a1 - a0 >= HALF_HOUR);
    if (ranges.length) out.push({ day: noon, ranges });
  }
  return out;
}

function windowsText(s, wins) {
  return wins.map((w) => `${L.fmtDay(w.day, s.tz)}: ${w.ranges.map(([a, b]) => `${L.fmtTime(a, s.tz)} - ${L.fmtTime(b, s.tz)}`).join(', ')} ${L.tzLabel(w.day, s.tz)}`).join('\n');
}

// evaluate_script may wrap the JSON in text when it saves to a file: take the outermost JSON value.
function parseLoose(text) {
  const a = text.search(/[[{]/);
  if (a < 0) throw new Error('no JSON found in the inbox file');
  const b = text.lastIndexOf(text[a] === '{' ? '}' : ']');
  return JSON.parse(text.slice(a, b + 1));
}

function loadNew(p) { try { return JSON.parse(fs.readFileSync(fileOf(p, 'new.json'), 'utf8')); } catch { return []; } }

function nums(spec) {
  const out = [];
  for (const part of String(spec).split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error(`--n "${spec}" must look like 3 or 1,2,5-9`);
    for (let i = +m[1]; i <= +(m[2] || m[1]); i++) out.push(i);
  }
  return out;
}

// The mail an add / book refers to: a numbered row of the last listing, a key, or an earlier M<n> entry.
function target(p, a, entries) {
  if (a.n != null && a.n !== true) {
    const row = loadNew(p).find((r) => r.n === +a.n);
    if (!row) throw new Error(`row ${a.n} is not in the last listing (run "new" again)`);
    return { key: row.key, conv: row.conv, from: row.from, addr: row.addr, subject: row.subject, folder: row.folder };
  }
  // --replaces M3: the thread of card M3, which gets a new card (--mid M7)
  const mid = str(a.replaces) || (a.key ? undefined : str(a.mid));
  if (mid) {
    const prev = entries.filter((e) => e.t === 'mail' && e.mid === mid).pop();
    if (!prev) throw new Error(`no ledger entry carries ${mid}`);
    return { key: prev.key, conv: prev.conv, from: prev.from, addr: prev.addr, subject: prev.subject, folder: prev.folder, cls: prev.cls, company: prev.company, title: prev.title };
  }
  if (a.key && a.key !== true) return { key: String(a.key) };
  return null;
}

const str = (v) => (v == null || v === true ? undefined : String(v));
const json = (o) => JSON.stringify(o, null, 1);

// The address that asks Outlook for one conversation; scripts/cdp/outlook-thread.js reads the thread it opens.
const FOLDER_SEG = { inbox: 'inbox', junk: 'junkemail', 'junk email': 'junkemail', junkemail: 'junkemail', sentitems: 'sentitems', 'sent items': 'sentitems' };
const threadUrl = (t) => (t && t.conv ? `https://outlook.live.com/mail/0/${FOLDER_SEG[String(t.folder || 'inbox').toLowerCase()] || 'inbox'}/id/${encodeURIComponent(t.conv)}` : '');

const cell = (v) => String(v == null ? '' : v).replace(/\s*\|\s*/g, ' / '); // '|' separates the columns
const rowLine = (r, width) => [r.n, cell(r.time), cell(r.from) + (r.addr ? ` <${r.addr}>` : ''), cell(r.subject), r.hint || '-', cell(clip(r.preview, width)) + (r.pending ? ` | waiting: ${r.pending}` : '')].join(' | ');
// a row of a thread that waits on an M<n> card is never routine
const isRoutine = (r) => ROUTINE.includes(r.hint) && !r.pending;

// [1,2,3,7] -> "1-3,7", the form --n takes
function spans(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `${list[i]}-${list[j]}` : String(list[i]));
    i = j;
  }
  return out.join(',');
}

// The listing as text, small enough for one tool result whatever the inbox holds: rows to judge in full,
// routine rows (receipts, codes, alerts) as one line per sender. Every row is in mail/<id>/new.json.
const LIST_MAX = 80, GROUP_MAX = 60;
function listing(rows) {
  const judge = rows.filter((r) => !isRoutine(r)), routine = rows.filter(isRoutine);
  const lines = [];
  if (judge.length) {
    lines.push(`To judge (${judge.length}): n | time | from | subject | hint | preview`);
    for (const r of judge.slice(0, LIST_MAX)) lines.push(rowLine(r, 110));
    if (judge.length > LIST_MAX) lines.push(`... ${judge.length - LIST_MAX} more: show --n ${spans(judge.slice(LIST_MAX).map((r) => r.n))}`);
  }
  if (routine.length) {
    const groups = new Map();
    for (const r of routine) {
      const k = `${r.hint} | ${cell(r.addr || r.from || '?')}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const sorted = [...groups.entries()].sort((x, y) => y[1].length - x[1].length);
    lines.push(`Routine (${routine.length}), one line per sender: hint | sender | count | rows | first subject`);
    for (const [k, g] of sorted.slice(0, GROUP_MAX)) lines.push(`${k} | ${g.length} | ${clip(spans(g.map((r) => r.n)), 48)} | ${cell(clip(g[0].subject, 70))}`);
    if (sorted.length > GROUP_MAX) lines.push(`... ${sorted.length - GROUP_MAX} more senders with ${sorted.slice(GROUP_MAX).reduce((m, [, g]) => m + g.length, 0)} rows: show --hint ${ROUTINE.join(',')}`);
  }
  return lines;
}

// Senders a mail run judged as noise at least LEARN_MIN times and never as anything else (scripts/mail/precheck.js
// skips their rows without a model run). Only judgments count: rows skipped in bulk by hint are not a judgment.
const LEARN_MIN = 2;
function learnedNoise(entries) {
  const by = new Map();
  for (const e of entries) {
    if (e.t !== 'mail' || !e.addr) continue;
    const addr = String(e.addr).toLowerCase();
    const judged = !(e.action === 'skipped' && ROUTINE.includes(e.note)) && e.note !== LEARNED_NOTE;
    const c = by.get(addr) || { noise: 0, other: 0 };
    if (e.cls !== 'noise') c.other++; else if (judged) c.noise++;
    by.set(addr, c);
  }
  return new Set([...by].filter(([, c]) => c.noise >= LEARN_MIN && !c.other).map(([a]) => a));
}
const LEARNED_NOTE = 'learned noise sender';

// Pre-check notes for the model run that follows it (warnings of the listing): mail/<id>/precheck.json.
function loadPrecheck(p) { try { return JSON.parse(fs.readFileSync(fileOf(p, 'precheck.json'), 'utf8')); } catch { return null; } }

const COMMANDS = {
  // Rows of the last listing that are in no ledger entry yet, as "new" prints them (mode "judge": the
  // pre-check listed the folders and skipped the routine rows; numbers stay valid for skip / add --n).
  left({ p, entries }) {
    const done = new Set(entries.filter((e) => e.t === 'mail').map((e) => e.key));
    const rows = loadNew(p).filter((r) => !done.has(r.key));
    const pre = loadPrecheck(p) || {};
    const head = `Left from the pre-check listing (${pre.when || '?'}): ${rows.length} rows${pre.skipped ? ` (already skipped: ${pre.skipped})` : ''}`;
    return { code: 0, out: [head, ...(pre.warnings || []), ...listing(rows)].join('\n') };
  },

  start({ p, s, now, entries }) {
    fs.mkdirSync(path.dirname(fileOf(p, 'new.json')), { recursive: true }); // the page scripts save their output here
    const { since, first } = sinceOf(entries, now);
    return {
      code: 0,
      out: json({
        mailbox: s.mailbox, now: L.fmtWhen(now, s.tz), since: L.fmtWhen(since, s.tz), firstRun: first,
        reply: replyMode(s, entries, now),
        open: openItems(entries).map((e) => ({ mid: e.mid, action: e.action, from: e.from, subject: e.subject })),
        interviews: interviews(entries).filter((b) => b.startUtc > now).map((b) => `${L.fmtWhen(b.startUtc, s.tz)} - ${b.company || '?'}`),
      }),
    };
  },

  new({ p, s, a, now, entries }) {
    const src = str(a.file) ? path.resolve(str(a.file)) : fileOf(p, 'inbox.json');
    const data = parseLoose(fs.readFileSync(src, 'utf8'));
    if (data && data.error) return { code: 2, out: 'inbox script error: ' + data.error };
    const rows = Array.isArray(data) ? data : data.rows || [];
    const folder = str(a.folder) || data.folder || 'Inbox';
    const { since, first } = sinceOf(entries, now);
    const done = new Set(entries.filter((e) => e.t === 'mail').map((e) => e.key));
    const waiting = new Map(openItems(entries).filter((e) => e.conv).map((e) => [e.conv, e.mid]));
    const keep = a.append ? loadNew(p) : [];
    const seen = new Set(keep.map((r) => r.key));
    let n = keep.reduce((m, r) => Math.max(m, r.n), 0), known = 0, old = 0;
    const fresh = [];
    for (const r of rows) {
      if (!r || !r.key) continue;
      if (done.has(r.key) || seen.has(r.key)) { known++; continue; }
      if (r.when && r.when < since) { old++; continue; }
      seen.add(r.key);
      fresh.push({
        n: ++n, key: String(r.key), conv: r.conv || null, folder, from: clip(r.from, 80), addr: r.addr || null,
        subject: clip(r.subject, 120), preview: clip(r.preview, 200), time: clip(r.time, 30), when: r.when || null,
        hint: hint(r, s), pending: waiting.get(r.conv) || null,
      });
    }
    fs.mkdirSync(path.dirname(fileOf(p, 'new.json')), { recursive: true });
    fs.writeFileSync(fileOf(p, 'new.json'), JSON.stringify(keep.concat(fresh)));
    const head = `${folder}: ${fresh.length} new of ${rows.length} listed (${known} already handled, ${old} older than ${L.fmtWhen(since, s.tz)}${first ? ', first run: 7 days back' : ''})`;
    // What the page script saw of the list itself: a list that is filtered, sorted another way or cut short hides mail.
    const warn = [];
    if (data.sort && !/by date/i.test(data.sort)) warn.push(`warning: the list is "${clip(data.sort, 40)}", not sorted by date - rows may be missing`);
    if (data.filter && !/^filter$/i.test(String(data.filter).trim())) warn.push(`warning: a list filter is on ("${clip(data.filter, 40)}") - rows may be missing`);
    const times = rows.map((r) => r && r.when).filter(Boolean);
    if ((data.stopped === 'max rows' || data.stopped === 'time') && times.length && Math.min(...times) > since) warn.push(`warning: the listing stopped early (${data.stopped}) - mail older than ${L.fmtWhen(Math.min(...times), s.tz)} was not listed`);
    return { code: 0, out: [head, ...warn, ...listing(fresh)].join('\n') };
  },
  url({ p, a, entries }) {
    if (str(a.n)) {
      const rows = loadNew(p), want = nums(a.n);
      const missing = want.filter((i) => !rows.some((r) => r.n === i));
      if (missing.length) throw new Error(`rows not in the last listing: ${missing.join(', ')}`);
      return { code: 0, out: want.map((i) => `${i} | ${threadUrl(rows.find((r) => r.n === i)) || 'no conversation id'}`).join('\n') };
    }
    const t = str(a.mid) ? target(p, { mid: a.mid }, entries) : null;
    if (!t) throw new Error('url needs --n 1,2,5-9 or --mid M3');
    return { code: 0, out: threadUrl(t) || 'no conversation id' };
  },

  // Full lines of rows of the last listing (new prints routine rows by sender only).
  show({ p, a }) {
    const rows = loadNew(p);
    let picked;
    if (str(a.hint)) {
      const hints = str(a.hint).split(',').map((h) => h.trim());
      picked = rows.filter((r) => hints.includes(r.hint || '-'));
    } else if (str(a.n)) {
      const want = new Set(nums(a.n));
      picked = rows.filter((r) => want.has(r.n));
    } else throw new Error('show needs --n or --hint');
    const lines = picked.slice(0, LIST_MAX).map((r) => rowLine(r, 140));
    if (picked.length > LIST_MAX) lines.push(`... ${picked.length - LIST_MAX} more: show --n ${spans(picked.slice(LIST_MAX).map((r) => r.n))}`);
    return { code: 0, out: lines.join('\n') || 'no such rows in the last listing' };
  },

  skip({ p, s, a, now, entries }) {
    const rows = loadNew(p);
    const byHint = str(a.hint);
    let picked;
    if (byHint) {
      const hints = byHint.split(',').map((h) => h.trim()).filter(Boolean);
      const bad = hints.filter((h) => !ROUTINE.includes(h));
      if (bad.length) throw new Error(`--hint takes only: ${ROUTINE.join(', ')} (other rows are judged one by one: --n)`);
      picked = rows.filter((r) => hints.includes(r.hint) && isRoutine(r));
    } else if (str(a.n)) {
      const want = nums(a.n), missing = want.filter((i) => !rows.some((r) => r.n === i));
      if (missing.length) throw new Error(`rows not in the last listing: ${missing.join(', ')}`);
      picked = want.map((i) => rows.find((r) => r.n === i));
    } else throw new Error('skip needs --n or --hint');
    const given = str(a.class);
    if (given && !CLASSES.includes(given)) throw new Error(`class must be one of: ${CLASSES.join(', ')}`);
    const done = new Set(entries.filter((e) => e.t === 'mail').map((e) => e.key));
    picked = picked.filter((r) => !done.has(r.key));
    const counts = {};
    for (const r of picked) {
      const cls = given || (byHint && r.hint === 'ours' ? 'ours' : 'noise');
      append(p, { t: 'mail', ts: now, key: r.key, conv: r.conv, folder: r.folder, from: r.from, addr: r.addr, subject: r.subject, cls, action: 'skipped', note: str(a.note) || (byHint ? r.hint : undefined) });
      const label = byHint ? r.hint : cls;
      counts[label] = (counts[label] || 0) + 1;
    }
    const what = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');
    if (picked.length) logLine(p, s, `skipped ${picked.length} from the list, not opened: ${what}${str(a.note) ? ` (${clip(a.note, 120)})` : ''}`, now);
    return { code: 0, out: `ok: ${picked.length} skipped${what ? ` (${what})` : ''}` };
  },

  add({ p, s, a, now, entries }) {
    const t = target(p, a, entries);
    if (!t) throw new Error('add needs --n, --key or --mid');
    const cls = str(a.class) || t.cls;
    const action = str(a.action);
    if (!CLASSES.includes(cls)) throw new Error(`--class must be one of: ${CLASSES.join(', ')}`);
    if (!ACTIONS.includes(action)) throw new Error(`--action must be one of: ${ACTIONS.join(', ')}`);
    const via = str(a.via);
    if (action === 'sent') {
      if (via !== 'approved' && via !== 'auto') throw new Error('a sent reply needs --via approved (the user answered Send) or --via auto');
      const m = replyMode(s, entries, now);
      if (via === 'auto' && m.mode !== 'send') return { code: 2, out: `refused: automatic replies are off (${m.why}). The reply must stay a draft with an M<n> card.` };
      if (via === 'approved' && !str(a.mid)) throw new Error('--via approved needs the --mid of the card the user answered');
    }
    if ((action === 'draft' || action === 'asked') && !str(a.mid)) throw new Error(`--action ${action} needs the --mid of its card`);
    const old = str(a.replaces);
    if (old) {
      // a new card for the same thread (a corrected draft, a follow-up question): the old card is closed first
      if (action !== 'draft' && action !== 'asked') throw new Error('--replaces goes with --action draft or asked and the --mid of the new card');
      if (old === str(a.mid)) throw new Error('--replaces and --mid must be two different cards');
      append(p, { t: 'mail', ts: now, key: t.key, conv: t.conv || undefined, folder: t.folder, from: t.from, addr: t.addr || undefined, subject: t.subject, cls: t.cls, action: 'discarded', mid: old, company: t.company, title: t.title, note: `replaced by ${str(a.mid)}` });
    }
    const e = append(p, {
      t: 'mail', ts: now, key: t.key, conv: t.conv || undefined, folder: t.folder, from: t.from, addr: t.addr || undefined, subject: t.subject,
      cls, action, via, mid: str(a.mid), company: str(a.company) || t.company, title: str(a.title) || t.title, note: str(a.note),
    });
    logLine(p, s, [cls, action + (via ? ` (${via})` : '') + (e.mid ? ` ${e.mid}` : ''), `${e.from || '?'}${e.addr ? ` <${e.addr}>` : ''}`, `"${clip(e.subject, 90)}"`, e.company, e.note && clip(e.note, 160)].filter(Boolean).join(' - '), now);
    return { code: 0, out: `ok: ${cls} / ${action}${e.mid ? ' ' + e.mid : ''}` };
  },

  mode({ s, now, entries }) { return { code: 0, out: json(replyMode(s, entries, now)) }; },

  pending({ entries }) {
    return { code: 0, out: json(openItems(entries).map((e) => ({ mid: e.mid, action: e.action, cls: e.cls, from: e.from, addr: e.addr, subject: e.subject, company: e.company, folder: e.folder, note: e.note, url: threadUrl(e) }))) };
  },

  slot({ s, a, now, entries }) {
    const start = L.parseWhen(str(a.time), L.resolveTz(str(a.tz) || s.tz));
    const r = checkSlot(s, entries, start, parseInt(a.minutes, 10) || 30, now);
    return { code: r.ok ? 0 : 2, out: json(r) };
  },

  book({ p, s, a, now, entries }) {
    const start = L.parseWhen(str(a.time), L.resolveTz(str(a.tz) || s.tz));
    const minutes = parseInt(a.minutes, 10) || 30;
    const r = checkSlot(s, entries, start, minutes, now);
    if (!r.ok && !a.force) return { code: 2, out: json({ ...r, booked: false }) };
    if (!str(a.company)) throw new Error('book needs --company');
    const t = target(p, a, entries) || {};
    append(p, { t: 'interview', ts: now, startUtc: start, minutes, company: str(a.company), title: str(a.title), key: t.key, conv: t.conv, mid: str(a.mid), forced: a.force ? r.reasons : undefined });
    logLine(p, s, `INTERVIEW booked - ${r.when} (${minutes} min) - ${str(a.company)}${str(a.title) ? ' - ' + str(a.title) : ''}${a.force && r.reasons.length ? ` - user override: ${r.reasons.join('; ')}` : ''}`, now);
    return { code: 0, out: json({ ...r, ok: true, booked: true }) };
  },

  cancel({ p, s, a, now, entries }) {
    const start = L.parseWhen(str(a.time), L.resolveTz(str(a.tz) || s.tz));
    const hit = interviews(entries).find((b) => b.startUtc === start);
    if (!hit) return { code: 2, out: `no booked interview at ${L.fmtWhen(start, s.tz)}` };
    append(p, { t: 'interview-cancel', ts: now, startUtc: start });
    logLine(p, s, `interview removed - ${L.fmtWhen(start, s.tz)} - ${hit.company || '?'}`, now);
    return { code: 0, out: `ok: removed ${L.fmtWhen(start, s.tz)} - ${hit.company || '?'}` };
  },

  windows({ s, a, now, entries }) {
    const text = windowsText(s, freeWindows(s, entries, now, parseInt(a.days, 10) || 3));
    return { code: text ? 0 : 2, out: text || 'no free window in the next four weeks' };
  },

  checked({ p, s, a, now, entries }) {
    // The next check starts where this one ends, so a row that is in no ledger entry would never be listed again.
    const done = new Set(entries.filter((e) => e.t === 'mail').map((e) => e.key));
    const left = loadNew(p).filter((r) => !done.has(r.key)).map((r) => r.n);
    if (left.length) return { code: 2, out: `not finished: ${left.length} rows of the last listing are in no ledger entry (show --n ${clip(spans(left), 120)}). Close them with add / skip, or end the run without "checked": the next check lists them again.` };
    append(p, { t: 'check', ts: now, note: str(a.note) });
    logLine(p, s, `check finished${str(a.note) ? ' - ' + clip(a.note, 300) : ''}`, now);
    return { code: 0, out: 'ok' };
  },

  // A fact the user gave in answer to an M<n> card goes into the "Shareable facts" list of the profile file,
  // as one bullet. The settings table above the list stays the user's: an unattended mail run cannot edit the
  // profile file itself (scripts/mail/guard.js), and a bullet is never read as a setting.
  fact({ p, s, a, now }) {
    const mid = str(a.mid);
    if (!/^M\d+$/.test(mid)) throw new Error('fact needs --mid M<n>, the card the user answered');
    const raw = str(a.file) ? fs.readFileSync(path.resolve(str(a.file)), 'utf8') : str(a.text);
    const text = clip(raw.replace(/[|`<>]/g, ' '), 240).replace(/^[-#*\s]+/, '');
    if (!text) throw new Error('fact needs --text "Label: value" (or --file f)');
    const file = path.join(L.dirs().profiles, p.id + '.md');
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split(/\r?\n/);
    const head = lines.findIndex((l) => /^## Mail replies\b/.test(l));
    let end = lines.findIndex((l, i) => i > head && /^## /.test(l));
    if (end < 0) end = lines.length;
    const list = lines.findIndex((l, i) => i > head && i < end && /^Shareable facts\b/i.test(l));
    if (list < 0) throw new Error(`${file} has no "Shareable facts" list under "## Mail replies"`);
    let last = list;
    while (last + 1 < end && /^(- |[ \t]+\S)/.test(lines[last + 1])) last++; // bullets and their continuation lines
    const bullets = [];
    for (let i = list + 1; i <= last; i++) if (lines[i].startsWith('- ')) bullets.push(i);
    if (bullets.some((i) => lines[i].startsWith(`- ${text} (user, `))) return { code: 0, out: 'ok: already on file' };
    const z = L.zonedParts(now, s.tz);
    const bullet = `- ${text} (user, ${mid}, ${z.y}-${pad(z.m)}-${pad(z.d)})`;
    // "Work mode: ?" (not set) is replaced; a bullet that already has a value is kept and the new one added.
    const label = (t) => t.replace(/^- /, '').split(':')[0].replace(/\(.*?\)/g, '').trim().toLowerCase();
    const unset = (l) => l.includes(':') && /^[\s?]*$/.test(l.slice(l.indexOf(':') + 1));
    const open = text.includes(':') ? bullets.find((i) => unset(lines[i]) && label(lines[i]) === label(text)) : undefined;
    if (open != null) lines[open] = bullet; else lines.splice(last + 1, 0, bullet);
    fs.writeFileSync(file, lines.join(src.includes('\r\n') ? '\r\n' : '\n'));
    logLine(p, s, `fact saved (${mid}): ${text}`, now);
    return { code: 0, out: 'ok: ' + bullet };
  },
};

function run(argv, nowArg) {
  const a = L.parseArgs(argv);
  const [cmd, who] = a._;
  if (!cmd || !Object.hasOwn(COMMANDS, cmd)) return { code: 1, out: USAGE };
  const now = nowArg || (process.env.BIDBOT_MAIL_NOW ? Date.parse(process.env.BIDBOT_MAIL_NOW) : Date.now());
  try {
    const p = L.person(who);
    return COMMANDS[cmd]({ p, s: L.mailSettings(p), a, now, entries: read(p) });
  } catch (e) {
    return { code: 1, out: 'error: ' + e.message };
  }
}

if (require.main === module) {
  const r = run(process.argv.slice(2));
  process.stdout.write(r.out + '\n');
  process.exitCode = r.code;
}

module.exports = { run, read, replyMode, checkSlot, freeWindows, windowsText, sinceOf, openItems, hint, learnedNoise, isRoutine, CLASSES, ACTIONS, ROUTINE, LEARNED_NOTE };
