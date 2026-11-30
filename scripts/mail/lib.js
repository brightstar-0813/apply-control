'use strict';
// Shared by scripts/mail/*.js (skill mail-check): the enabled people, the "## Mail replies" settings of a
// profile file, time-zone arithmetic (Intl only, no library) and a tiny argv parser.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

// Read at call time so tests can point them at temp folders.
const dirs = () => ({
  mail: process.env.BIDBOT_MAIL_DIR || path.join(ROOT, 'mail'),
  profiles: process.env.BIDBOT_PROFILES_DIR || path.join(ROOT, 'profiles'),
  runs: process.env.BIDBOT_RUNS_DIR || path.join(ROOT, 'runs'),
  downloads: process.env.BIDBOT_DOWNLOADS_DIR || path.join(os.homedir(), 'Downloads'),
});

// CLAUDE.md rule 1: only these two people are enabled. Adding one = the user says so + profiles/index.md.
const PEOPLE = {
  avash: { key: 'avash', id: 'avash-chapagain', name: 'Avash', chromeDir: 'Profile 2', sheetTab: 'Avash-SF' },
  lewis: { key: 'lewis', id: 'dmario-lewis', name: 'Lewis', chromeDir: 'Profile 1', sheetTab: 'Lewis-SF' },
};

function person(arg) {
  const k = String(arg || '').trim().toLowerCase();
  const p = PEOPLE[k] || Object.values(PEOPLE).find((x) => x.id === k);
  if (!p) throw new Error(`unknown person "${arg || ''}" - enabled: ${Object.keys(PEOPLE).join(', ')} (CLAUDE.md rule 1)`);
  return p;
}

const DAY = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

// "Mon-Fri 10:00-16:00" -> { days: [1..5], fromMin: 600, toMin: 960 }
function parseWindows(text) {
  const m = String(text || '').match(/([A-Za-z]{3})[a-z]*\s*[-–]\s*([A-Za-z]{3})[a-z]*\s+(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const a = DAY[m[1].toLowerCase()], b = DAY[m[2].toLowerCase()];
  if (a == null || b == null) return null;
  const days = [];
  for (let d = a; ; d = (d + 1) % 7) { days.push(d); if (d === b) break; }
  const fromMin = +m[3] * 60 + +m[4], toMin = +m[5] * 60 + +m[6];
  return toMin > fromMin ? { days, fromMin, toMin } : null;
}

// The "| Mail setting | Value |" table under "## Mail replies" in profiles/<id>.md.
function mailSettings(p) {
  const file = path.join(dirs().profiles, p.id + '.md');
  const text = fs.readFileSync(file, 'utf8');
  const start = text.search(/^## Mail replies\b/m);
  if (start < 0) throw new Error(`${file} has no "## Mail replies" section (copy it from profiles/_template.md)`);
  const rest = text.slice(start).split(/\r?\n/).slice(1);
  const end = rest.findIndex((l) => /^## /.test(l));
  const kv = {};
  for (const l of end < 0 ? rest : rest.slice(0, end)) {
    const m = l.match(/^\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$/);
    if (!m || /^[-:\s]+$/.test(m[1])) continue;
    const v = m[2].replace(/[*`]/g, '').trim();
    kv[m[1].replace(/[*`]/g, '').trim().toLowerCase()] = v === '?' ? '' : v;
  }
  const win = parseWindows(kv['interview windows']) || { days: [1, 2, 3, 4, 5], fromMin: 600, toMin: 960 };
  const modeText = (kv['reply mode'] || 'draft').toLowerCase();
  const mode = /^draft-first/.test(modeText) ? 'draft-first' : /^send/.test(modeText) ? 'send' : 'draft';
  const tz = kv['time zone'] || 'America/New_York';
  resolveTz(tz);
  return {
    mailbox: (kv.mailbox || '').toLowerCase(),
    tz,
    days: win.days, fromMin: win.fromMin, toMin: win.toMin,
    noticeHours: parseInt(kv.notice, 10) || 24,
    mode,
    trial: mode === 'draft-first' ? parseInt((modeText.match(/\((\d+)\)/) || [])[1], 10) || 10 : 0,
    dailyCap: parseInt(kv['daily auto-reply cap'], 10) || 15,
    roleFit: (kv['role fit'] || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
    outreachResume: kv['outreach resume'] || '',
    signOff: kv['sign-off'] || '',
  };
}

// ---- time zones -------------------------------------------------------------------------------

const TZ_ABBR = {
  et: 'America/New_York', est: 'America/New_York', edt: 'America/New_York', eastern: 'America/New_York',
  ct: 'America/Chicago', cst: 'America/Chicago', cdt: 'America/Chicago', central: 'America/Chicago',
  mt: 'America/Denver', mst: 'America/Denver', mdt: 'America/Denver', mountain: 'America/Denver',
  pt: 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', pacific: 'America/Los_Angeles',
  utc: 'UTC', gmt: 'UTC', ist: 'Asia/Kolkata', bst: 'Europe/London', cet: 'Europe/Berlin', cest: 'Europe/Berlin',
};

function resolveTz(name) {
  const raw = String(name || '').trim();
  const tz = TZ_ABBR[raw.toLowerCase()] || raw;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new Error(`unknown time zone "${raw}" - give an IANA name such as America/Chicago`); }
  return tz;
}

const fmtCache = new Map();
function partsFmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }));
  }
  return fmtCache.get(tz);
}

// Wall-clock parts of an instant in a zone.
function zonedParts(ts, tz) {
  const o = {};
  for (const part of partsFmt(tz).formatToParts(new Date(ts))) o[part.type] = part.value;
  return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour % 24, mm: +o.minute, dow: DAY[o.weekday.toLowerCase()] };
}

// Instant of a wall-clock time in a zone (day / month overflow is fine: d = 32 rolls over).
function zonedToUtc({ y, m, d, hh = 0, mm = 0 }, tz) {
  const want = Date.UTC(y, m - 1, d, hh, mm);
  let ts = want;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(ts, tz);
    const got = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
    if (got === want) break;
    ts += want - got;
  }
  return ts;
}

// "2026-12-02 14:00", "2026-12-02T14:00", "2026-12-02 2:00 PM" in the given zone -> instant.
function parseWhen(text, tz) {
  const m = String(text || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})\s*([ap])\.?m?\.?$|^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/i);
  if (!m) throw new Error(`time "${text}" must look like "2026-12-02 14:00" or "2026-12-02 2:00 PM"`);
  const g = m[1] ? m.slice(1, 7) : m.slice(7, 12);
  let hh = +g[3];
  if (m[1]) { const pm = g[5].toLowerCase() === 'p'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
  if (hh > 23 || +g[4] > 59 || +g[1] < 1 || +g[1] > 12 || +g[2] < 1 || +g[2] > 31) throw new Error(`time "${text}" is not a valid date and time`);
  return zonedToUtc({ y: +g[0], m: +g[1], d: +g[2], hh, mm: +g[4] }, tz);
}

// Newer ICU puts a narrow no-break space before AM / PM; replies and logs get plain spaces.
const plain = (s) => s.replace(/[\u202f\u00a0]/g, ' ');

function fmtWhen(ts, tz) {
  return plain(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortGeneric',
  }).format(new Date(ts)));
}
function fmtDay(ts, tz) {
  return plain(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ts)));
}
function fmtTime(ts, tz) {
  return plain(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ts)));
}
function tzLabel(ts, tz) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortGeneric' }).formatToParts(new Date(ts)).find((x) => x.type === 'timeZoneName');
  return part ? part.value : tz;
}

// ---- argv -------------------------------------------------------------------------------------

// --name value, --name=value, --flag; everything else lands in _.
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (!a.startsWith('--') || a === '--') { out._.push(a); continue; }
    const k = a.slice(2), eq = k.indexOf('=');
    if (eq >= 0) out[k.slice(0, eq)] = k.slice(eq + 1);
    else if (i + 1 < argv.length && !String(argv[i + 1]).startsWith('--')) out[k] = String(argv[++i]);
    else out[k] = true;
  }
  return out;
}

// True when child is parent or lies inside it (Windows paths compare case-insensitively).
function inside(child, parent) {
  const norm = (x) => (process.platform === 'win32' ? path.resolve(x).toLowerCase() : path.resolve(x));
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

module.exports = {
  ROOT, dirs, PEOPLE, person, mailSettings, parseWindows,
  resolveTz, zonedParts, zonedToUtc, parseWhen, fmtWhen, fmtDay, fmtTime, tzLabel,
  parseArgs, inside,
};
