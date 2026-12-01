'use strict';
// Shared by scripts/mail/*.js (skill mail-check): the enabled people (profiles/index.md), the "## Mail replies" settings of a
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

// ---- people -------------------------------------------------------------------------------------
// Who a mail run may work for is data, not code: profiles/index.md (CLAUDE.md rule 1).
//   table "Bot profile id | Label | Track | Person sheet tab | ..."  -> the bot profiles and their sheet tabs
//   table "Dir | Chrome name | Person | Enabled"                     -> one row per Chrome profile. A person
//     counts when Enabled starts with "yes" and Person names bot profile id(s) of the first table.
// Short name (<p>) = the Chrome profile's name in lower case. <id> = the first bot profile id of the row
// (profiles/<id>.md, mail/<id>/). One person with two bot profiles (SF and DE) = one row with both ids.
// Nothing here enables anyone: the user does, and the row records it. No file or no table = nobody.
const DIR_RE = /^(Default|Profile \d{1,3})$/;
const KEY_RE = /^[a-z][a-z0-9_-]{0,30}$/;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const clean = (s) => String(s || '').replace(/[*`]/g, '').trim();
// A folder name directly under Downloads: no path separators, no "..", not a placeholder ("?", a dash).
const plainFolder = (n) => /^[^\\/:*?"<>|]+$/.test(n) && /[A-Za-z0-9]/.test(n) && !/^\.+$/.test(n);

// Every markdown table of a text: { head: [lower-case cells], rows: [[cells]] }, cells without * and `.
function mdTables(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*\|(.*)\|\s*$/);
    if (!m) { cur = null; continue; }
    const cells = m[1].split('|').map(clean);
    if (cells.every((c) => /^[-: ]*$/.test(c))) continue; // the |---|---| line
    if (!cur) { cur = { head: cells.map((c) => c.toLowerCase()), rows: [] }; out.push(cur); } else cur.rows.push(cells);
  }
  return out;
}

// { people: enabled and usable, off: rows that are not enabled, problems: enabled rows that cannot be used (why) }
function registry() {
  const file = path.join(dirs().profiles, 'index.md');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw new Error(`${file} is missing: it says who is enabled (CLAUDE.md rule 1), so nobody is`); }
  const tables = mdTables(text);
  const CHROME = ['dir', 'chrome name', 'person', 'enabled'];
  const botsT = tables.find((t) => t.head.includes('bot profile id'));
  const chromeT = tables.find((t) => CHROME.every((h) => t.head.includes(h)));
  if (!botsT || !chromeT) throw new Error(`${file}: the table "${botsT ? 'Dir | Chrome name | Person | Enabled' : 'Bot profile id | ... | Person sheet tab'}" is missing, so nobody is enabled`);

  const bots = new Map(); // bot profile id -> sheet tab ('' = none)
  const iId = botsT.head.indexOf('bot profile id'), iTab = botsT.head.findIndex((h) => h.includes('sheet tab'));
  for (const r of botsT.rows) {
    const id = (r[iId] || '').toLowerCase();
    if (KEY_RE.test(id)) bots.set(id, iTab >= 0 && plainFolder(r[iTab] || '') ? r[iTab] : '');
  }

  const [iDir, iName, iWho, iOn] = CHROME.map((h) => chromeT.head.indexOf(h));
  const people = [], off = [], problems = [];
  for (const r of chromeT.rows) {
    const ids = [...new Set((r[iWho] || '').toLowerCase().split(/[^a-z0-9_-]+/).filter((x) => bots.has(x)))];
    const on = /^yes\b/i.test(r[iOn] || '');
    const name = r[iName] || '', chromeDir = r[iDir] || '';
    const rec = { key: slug(name), id: ids[0] || '', ids, name, chromeDir, sheetTabs: [...new Set(ids.map((i) => bots.get(i)).filter(Boolean))] };
    if (!ids.length) {
      // "Tools" and other rows without a bot person are not mail people; an enabled one is a mistake worth naming.
      if (on) problems.push({ ...rec, why: `the row of Chrome profile "${chromeDir}" is enabled, but its Person cell names no id of the "Bot profile id" table` });
      continue;
    }
    if (!on) { off.push(rec); continue; }
    const why = !DIR_RE.test(chromeDir) ? `Dir "${chromeDir}" must be "Default" or "Profile <n>"`
      : !KEY_RE.test(rec.key) ? `Chrome name "${name}" gives no short name (letters, digits, - or _, starting with a letter)` : '';
    if (why) problems.push({ ...rec, why }); else people.push(rec);
  }
  // One enabled row per Chrome profile, per short name and per bot profile id: a clash drops both rows.
  const clash = (x, y) => x.key === y.key || x.chromeDir === y.chromeDir || x.ids.some((i) => y.ids.includes(i));
  const dup = people.filter((x) => people.some((y) => y !== x && clash(x, y)));
  for (const d of dup) problems.push({ ...d, why: `two enabled rows share a Chrome profile, a Chrome name or a bot profile id (${d.name}, ${d.chromeDir})` });
  return { people: people.filter((x) => !dup.includes(x)), off, problems, bots: [...bots.keys()] };
}

// By short name, Chrome profile name or bot profile id. Throws for everyone who is not an enabled row.
function person(arg) {
  const k = String(arg || '').trim().toLowerCase();
  const r = registry();
  const hit = (list) => (k ? list.find((x) => x.key === k || x.ids.includes(k) || x.name.toLowerCase() === k) : undefined);
  const p = hit(r.people);
  if (p) return p;
  const bad = hit(r.problems);
  if (bad) throw new Error(`person "${arg}" cannot be used - profiles/index.md: ${bad.why}`);
  const no = hit(r.off);
  if (no) throw new Error(`person "${arg}" is not enabled: profiles/index.md lists Chrome profile "${no.chromeDir}" (${no.name}) as not enabled, and only the user enables a profile (CLAUDE.md rule 1)`);
  if (r.bots.includes(k)) throw new Error(`person "${arg}" is not enabled: profiles/index.md has no enabled Chrome profile row for that bot profile (CLAUDE.md rule 1)`);
  throw new Error(`unknown person "${arg || ''}" - enabled: ${r.people.map((x) => x.key).join(', ') || 'nobody'} (profiles/index.md, CLAUDE.md rule 1)`);
}

// The person's job folders under Downloads: the "Job folders" row of the profile file, else the sheet tab(s).
function jobDirs(p) {
  let names = [];
  try { names = mailSettings(p).jobFolders; } catch { /* no profile file or no section: the sheet tabs */ }
  if (!names.length) names = p.sheetTabs || [];
  const root = dirs().downloads;
  return [...new Set(names)].filter(plainFolder).map((n) => path.join(root, n));
}

// The enabled people and whether each is ready for a mail run: { key, id, ids, name, chromeDir, ready, why }.
// No mailbox address in the output (it goes to the dashboard and to logs).
function mailPeople() {
  const rows = registry().people.map((p) => {
    let why = '', mailbox = '';
    try {
      const s = mailSettings(p);
      mailbox = s.mailbox;
      // A placeholder left in from the template is not an address either.
      if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(mailbox)) why = 'the Mailbox row under "## Mail replies" is not set';
      else if (s.app !== 'outlook') why = 'the mailbox is on Gmail, and this skill works on Outlook on the web only';
    } catch (e) {
      why = e.code === 'ENOENT' ? 'the profile file is missing'
        : /no "## Mail replies"/.test(e.message) ? 'no "## Mail replies" section (copy it from profiles/_template.md)' : e.message;
    }
    return { key: p.key, id: p.id, ids: p.ids, name: p.name, chromeDir: p.chromeDir, ready: !why, why, mailbox };
  });
  // One mailbox, one person: a copied profile file must not make a run answer with someone else's facts.
  const twins = rows.filter((x) => x.mailbox && rows.some((y) => y !== x && y.mailbox === x.mailbox));
  for (const x of twins) {
    if (!x.ready) continue;
    x.ready = false;
    x.why = `the Mailbox row is the same as in profiles/${twins.find((y) => y !== x && y.mailbox === x.mailbox).id}.md`;
  }
  return rows.map(({ mailbox, ...x }) => x);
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
  const mailbox = (kv.mailbox || '').toLowerCase();
  return {
    mailbox,
    app: /@(gmail|googlemail)\.com$/.test(mailbox) ? 'gmail' : 'outlook', // the page scripts know Outlook on the web only
    jobFolders: (kv['job folders'] || '').split(',').map((x) => x.trim()).filter(Boolean),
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
  ROOT, dirs, registry, person, mailPeople, jobDirs, slug, mailSettings, parseWindows,
  resolveTz, zonedParts, zonedToUtc, parseWhen, fmtWhen, fmtDay, fmtTime, tzLabel,
  parseArgs, inside,
};
