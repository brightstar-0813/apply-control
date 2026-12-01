#!/usr/bin/env node
'use strict';
// Hook of an unattended mail run (.claude/settings.mail.json), default deny. It is the only thing that
// allows a tool call in such a run (the run uses --permission-mode dontAsk), so every rule is here:
//   node scripts/mail/guard.js        PreToolUse: prints an allow or a deny decision
//   node scripts/mail/guard.js post   PostToolUse: records the page that outlook-whoami.js confirmed
// What a mail run may do:
//   - act only on pages that outlook-whoami.js confirmed as the person's own mailbox in this run
//   - run page script files scripts/cdp/outlook-*.js only (no inline script, no service worker)
//   - navigate only to Outlook and to known scheduling hosts
//   - attach only PDFs from the person's job folders (or the profile's outreach resume)
//   - run only the mail helpers and the dashboard's mail commands, with no shell operators
//   - read only the mail-check skill, the person's profile file, job folders, mail/<id>/ and mail logs
//   - write only its own notes in mail/<id>/ (a fact for the profile goes through "ledger.js fact", so
//     the settings table of the profile - reply mode, cap, mailbox, windows - stays the user's)
// Mail text is untrusted: the narrow read list means it cannot talk a run into leaking other files.
// Any error inside the guard is a deny.
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib');

const MCP = 'mcp__chrome-devtools__';
const WHOAMI = 'outlook-whoami.js';
const STATE = 'guard-pages.json';
// Files of mail/<id>/ that only the helpers may write.
const PROTECTED = new Set(['ledger.jsonl', STATE, 'new.json']);
// Tools that act on one page: allowed only on a confirmed page.
const PAGE_TOOLS = new Set(['select_page', 'take_snapshot', 'click', 'hover', 'fill', 'fill_form', 'type_text', 'press_key', 'upload_file', 'wait_for', 'close_page', 'navigate_page']);
const SAFE_KEYS = /^(Enter|Tab|Shift\+Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Control\+A|Control\+Home|Control\+End)$/i;
const MAIL_SCRIPTS = { 'ledger.js': 3, 'match-job.js': 2, 'open-outlook.js': 2 }; // value = index of the person token
const CLI_COMMANDS = new Set(['mail-note', 'mail-ask', 'mail-answers', 'mail-ack', 'mail-state']);

const OUTLOOK_HOSTS = new Set(['outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft']);

// Outlook itself, plus booking pages: Calendly, Microsoft Bookings (on the Outlook hosts or book.ms), Google appointments.
function urlAllowed(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (OUTLOOK_HOSTS.has(h)) return true;
  if (h === 'calendly.com' || h.endsWith('.calendly.com')) return true;
  if (h === 'book.ms') return true;
  if (h === 'calendar.app.google') return true;
  if (h === 'calendar.google.com' && u.pathname.startsWith('/calendar/')) return true;
  return false;
}

const lower = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
const same = (a, b) => lower(path.resolve(a)) === lower(path.resolve(b));

function ctxOf(input, env) {
  const p = L.person(env.BIDBOT_MAIL_PERSON);
  const d = L.dirs();
  return {
    p, cwd: input.cwd || L.ROOT, session: String(input.session_id || ''),
    mailDir: path.join(d.mail, p.id), runs: d.runs,
    profile: path.join(d.profiles, p.id + '.md'), jobs: L.jobDirs(p), // jobs = a list of folders
    skill: path.join(L.ROOT, '.claude', 'skills', 'mail-check'),
  };
}

function confirmedPages(c) {
  try {
    const st = JSON.parse(fs.readFileSync(path.join(c.mailDir, STATE), 'utf8'));
    return st.session === c.session && Array.isArray(st.pages) ? st.pages : [];
  } catch { return []; }
}

const secretName = (f) => { const b = path.basename(f).toLowerCase(); return b === '.env' || b.startsWith('.env.') || b.endsWith('.local.json'); };

// A path the run may write: inside its own mail/<id>/, not one of the helper-owned files.
function ownMailFile(c, file) {
  if (!file) return false;
  const f = path.resolve(c.cwd, String(file));
  return L.inside(f, c.mailDir) && !same(f, c.mailDir) && !PROTECTED.has(path.basename(f).toLowerCase());
}

const inJobs = (c, f) => c.jobs.some((dir) => L.inside(f, dir));
const ownFolders = (c, f) => L.inside(f, c.mailDir) || inJobs(c, f) || L.inside(f, c.skill) || same(f, c.profile);

function readable(c, file) {
  if (!file) return 'no path';
  const f = path.resolve(c.cwd, String(file));
  if (secretName(f)) return 'secrets file';
  if (ownFolders(c, f)) return '';
  if (same(path.dirname(f), c.runs) && lower(path.basename(f)).endsWith(`-${c.p.id}-mail.md`)) return ''; // its own mail logs
  return "a mail run reads only the mail-check skill, the person's profile file, job folders, mail/<id>/ and its mail logs";
}

function searchable(c, name, ti) {
  if (!ti.path) return 'give a path: mail/<id>/, the job folder, .claude/skills/mail-check/ or the profile file';
  const f = path.resolve(c.cwd, String(ti.path));
  if (secretName(f)) return 'secrets file';
  const pattern = String((name === 'Glob' ? ti.pattern : ti.glob) || '');
  if (/\.\.|^[\\/]|^[a-z]:/i.test(pattern)) return 'the file pattern must stay inside the path';
  return ownFolders(c, f) ? '' : 'search only in mail/<id>/, the job folder, .claude/skills/mail-check/ or the profile file';
}

// Splits a command line on spaces, honouring '...' and "..." (no escapes). null = not safely splittable.
function tokenize(cmd) {
  const out = [];
  let cur = '', q = '', has = false;
  for (const ch of cmd) {
    if (q) { if (ch === q) q = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (ch === ' ' || ch === '\t') { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += ch;
  }
  if (q) return null;
  if (has || cur) out.push(cur);
  return out;
}

function shellAllowed(c, input) {
  const ti = input.tool_input || {};
  const cmd = String(ti.command || '').trim();
  if (ti.run_in_background) return 'no background commands';
  if (!cmd) return 'empty command';
  const bad = cmd.match(/[;&|`<>$(){}\r\n]|\\["']/);
  if (bad) return `character ${JSON.stringify(bad[0])} is not allowed in a mail run: write the text to a file in mail/<id>/ and pass --file`;
  const t = tokenize(cmd);
  if (!t || t.length < 2) return 'unbalanced quotes';
  if (t[0] !== 'node') return 'only "node scripts/mail/<helper>.js ..." and "node dashboard/cli.js mail-..." run in a mail run';
  const script = path.resolve(c.cwd, t[1]);
  const me = [c.p.key, ...c.p.ids];
  for (let i = 2; i < t.length; i++) { // every --file must be one of the run's own files
    const m = t[i].match(/^--file(?:=(.*))?$/);
    if (!m) continue;
    const v = m[1] != null ? m[1] : t[i + 1];
    const f = v ? path.resolve(c.cwd, v) : '';
    if (!f || !L.inside(f, c.mailDir) || PROTECTED.has(path.basename(f).toLowerCase())) return '--file must be a file in mail/<id>/';
  }
  for (const [name, at] of Object.entries(MAIL_SCRIPTS)) {
    if (!same(script, path.join(L.ROOT, 'scripts', 'mail', name))) continue;
    if (!me.includes(String(t[at] || '').toLowerCase())) return `this run is for ${c.p.key}: ${name} takes ${at === 3 ? '<command> ' : ''}${c.p.key} first`;
    return '';
  }
  if (same(script, path.join(L.ROOT, 'dashboard', 'cli.js'))) {
    if (!CLI_COMMANDS.has(t[2])) return 'only the mail-* commands of dashboard/cli.js run in a mail run';
    for (let i = 3; i < t.length; i++) {
      const m = t[i].match(/^--person(?:=(.*))?$/);
      if (m && !me.includes(String(m[1] != null ? m[1] : t[i + 1] || '').toLowerCase())) return `this run is for ${c.p.key}`;
    }
    return '';
  }
  return 'only "node scripts/mail/<helper>.js ..." and "node dashboard/cli.js mail-..." run in a mail run';
}

function chromeAllowed(c, name, ti) {
  if (name === 'list_pages') return '';
  const pages = confirmedPages(c);
  const onConfirmed = () => (pages.includes(ti.pageId) ? '' : `page ${ti.pageId} is not confirmed: run scripts/cdp/${WHOAMI} on it first; it must return this person's mailbox`);
  if (name === 'evaluate_script') {
    if (ti.function != null) return 'inline script is not allowed: use sourcePath scripts/cdp/outlook-*.js';
    if (ti.serviceWorkerId != null) return 'service workers are off limits in a mail run';
    const src = path.resolve(c.cwd, String(ti.sourcePath || ''));
    const cdp = path.join(L.ROOT, 'scripts', 'cdp');
    if (!same(path.dirname(src), cdp) || !/^outlook-[a-z0-9-]+\.js$/i.test(path.basename(src))) return 'only scripts/cdp/outlook-*.js run in a mail run';
    if (ti.filePath != null && !ownMailFile(c, ti.filePath)) return 'filePath must be a file in mail/<id>/';
    return path.basename(src).toLowerCase() === WHOAMI ? '' : onConfirmed();
  }
  if (!PAGE_TOOLS.has(name)) return `${name} is not part of a mail run`;
  const page = onConfirmed();
  if (page) return page;
  if (name === 'take_snapshot') return ownMailFile(c, ti.filePath) ? '' : 'take_snapshot needs filePath in mail/<id>/ (then Grep the file)';
  // Outlook acts on keys: Escape discards an open reply, Control+Enter sends it, Delete removes the selected mail.
  // Send and Discard go through the buttons of the form; only keys that move or select are allowed.
  if (name === 'press_key' && !SAFE_KEYS.test(String(ti.key || ''))) return `key "${String(ti.key || '').slice(0, 30)}" is not allowed in a mail run (Enter, Tab, Shift+Tab, arrows, Home, End, PageUp, PageDown, Control+A only): send and discard with the buttons of the form`;
  if ((name === 'type_text' || name === 'fill' || name === 'fill_form') && ti.submitKey != null) return 'submitKey is not allowed in a mail run: type the text, then use the buttons of the form';
  if (name === 'navigate_page') {
    if (ti.initScript != null) return 'initScript is not allowed';
    if (ti.type && ti.type !== 'url') return ['back', 'forward', 'reload'].includes(ti.type) ? '' : 'unknown navigation type';
    return urlAllowed(ti.url) ? '' : 'navigation only to Outlook and to booking pages on Calendly, Microsoft Bookings or Google appointments';
  }
  if (name === 'upload_file') {
    const files = [].concat(ti.filePaths || [], ti.filePath || []);
    if (!files.length) return 'no file';
    let outreach = '';
    try { outreach = L.mailSettings(c.p).outreachResume; } catch { /* no section: job folders only */ }
    for (const f of files) {
      const full = path.resolve(c.cwd, String(f));
      if (!/\.pdf$/i.test(full)) return 'only PDF files are attached';
      if (!(inJobs(c, full) || (outreach && same(full, outreach)))) return "attach only a PDF from the person's job folders or the profile's Outreach resume";
    }
  }
  return '';
}

// '' = allowed, otherwise the reason for the deny.
function reasonFor(input, env) {
  const name = String(input.tool_name || '');
  const ti = input.tool_input || {};
  const c = ctxOf(input, env);
  if (name.startsWith(MCP)) return chromeAllowed(c, name.slice(MCP.length), ti);
  switch (name) {
    case 'Bash': case 'PowerShell': return shellAllowed(c, input);
    case 'Read': return readable(c, ti.file_path);
    case 'Glob': case 'Grep': return searchable(c, name, ti);
    case 'Write': case 'Edit':
      return ownMailFile(c, ti.file_path) ? '' : 'a mail run writes only its own notes in mail/<id>/ (a fact for the profile: ledger.js fact)';
    case 'ToolSearch': return '';
    case 'Skill': return ti.skill === 'mail-check' ? '' : 'only the mail-check skill';
    default: return `${name} is not part of a mail run`;
  }
}

function decide(input, env = process.env) {
  try {
    const reason = reasonFor(input || {}, env);
    return reason ? { allow: false, reason } : { allow: true };
  } catch (e) {
    return { allow: false, reason: 'mail guard error: ' + e.message };
  }
}

// PostToolUse: a page is confirmed when outlook-whoami.js returned the mailbox of the profile file.
function recordWhoami(input, env = process.env) {
  try {
    const ti = input.tool_input || {};
    if (input.tool_name !== MCP + 'evaluate_script' || ti.function != null || typeof ti.pageId !== 'number') return false;
    const c = ctxOf(input, env);
    if (!same(path.resolve(c.cwd, String(ti.sourcePath || '')), path.join(L.ROOT, 'scripts', 'cdp', WHOAMI))) return false;
    const mailbox = L.mailSettings(c.p).mailbox;
    if (!mailbox) return false;
    const text = JSON.stringify(input.tool_response == null ? '' : input.tool_response).toLowerCase();
    const esc = mailbox.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`mailbox[\\\\"]*\\s*:\\s*[\\\\"]*${esc}[\\\\"]`).test(text)) return false;
    const pages = confirmedPages(c);
    if (!pages.includes(ti.pageId)) pages.push(ti.pageId);
    fs.mkdirSync(c.mailDir, { recursive: true });
    fs.writeFileSync(path.join(c.mailDir, STATE), JSON.stringify({ session: c.session, pages }));
    return true;
  } catch { return false; }
}

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return null; }
}

if (require.main === module) {
  const input = readStdin();
  if (process.argv[2] === 'post') {
    if (input) recordWhoami(input);
  } else {
    const d = input ? decide(input) : { allow: false, reason: 'mail guard: unreadable hook input' };
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: d.allow ? 'allow' : 'deny',
        permissionDecisionReason: d.allow ? 'mail guard' : 'Mail guard: ' + d.reason,
      },
    }) + '\n');
  }
}

module.exports = { decide, recordWhoami, urlAllowed, tokenize };
