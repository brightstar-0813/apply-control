'use strict';
// Mail lane: scheduled mailbox checks ("mail runs") beside the apply agent.
//  - own headless runner instance (label "Mail run"), one run at a time, one person per run
//  - own question namespace M<n> with its own answers queue (never the apply agent's messages)
//  - hook events marked lane:'mail' only write feed lines: no session / transcript / busy / wake
// Schedule times are wall-clock times in mail.tz (default US Eastern), whatever the server's own zone.
const fs = require('node:fs');
const path = require('node:path');
const { WORKSPACE } = require('./config');
const { redact, redactString, summarize, clip } = require('./redact');

// ---------- time (Intl only; correct across daylight-saving changes) ----------
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const fmtCache = new Map();
function fmtFor(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  return f;
}
const pad = (n) => String(n).padStart(2, '0');

/** Wall-clock parts of a timestamp in a zone: { y, m (1-12), d, hh, mm, ss, dow (0 = Sunday) }. */
function zonedParts(ts, tz) {
  const o = {};
  for (const p of fmtFor(tz).formatToParts(new Date(ts))) o[p.type] = p.value;
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), hh: Number(o.hour) % 24, mm: Number(o.minute), ss: Number(o.second), dow: DOW[o.weekday] };
}

/** Timestamp of a wall-clock time in a zone (offset guess, then corrected; a time skipped by DST moves forward). */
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

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const PERSON_RE = /^[a-z][a-z0-9_-]{0,30}$/;
function normCfg(c) {
  c = c || {};
  const times = [];
  for (const t of Array.isArray(c.times) ? c.times : ['09:00', '13:00', '17:00']) {
    // "HH:MM" from the config, or { hh, mm } when the config was normalised before (normCfg must be idempotent)
    const m = TIME_RE.exec(t && typeof t === 'object' ? `${t.hh}:${pad(t.mm)}` : String(t).trim());
    if (m) times.push({ hh: Number(m[1]), mm: Number(m[2]) });
  }
  times.sort((a, b) => a.hh * 60 + a.mm - (b.hh * 60 + b.mm));
  return {
    enabled: c.enabled === true,
    tz: c.tz || 'America/New_York',
    times,
    days: (Array.isArray(c.days) ? c.days : [1, 2, 3, 4, 5]).map(Number).filter((n) => n >= 0 && n <= 6),
    // null = everybody on the people list (see fileLister); a list of short names only narrows and orders it
    persons: Array.isArray(c.persons) ? [...new Set(c.persons.map((p) => String(p).toLowerCase()).filter((p) => PERSON_RE.test(p)))] : null,
    catchupMinutes: Number(c.catchupMinutes) > 0 ? Number(c.catchupMinutes) : 120,
    maxMinutes: Number(c.maxMinutes) > 0 ? Number(c.maxMinutes) : 25,
    model: c.model ? String(c.model) : null,
    settingsFile: c.settingsFile ? String(c.settingsFile) : null,
    precheck: c.precheck !== false,
  };
}

// Slots of the local calendar day `off` days from `base` (zone-local date); [] on a day that is switched off.
function daySlots(base, off, c) {
  const day = new Date(Date.UTC(base.y, base.m - 1, base.d + off));
  const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
  if (!c.days.includes(day.getUTCDay())) return [];
  return c.times.map(({ hh, mm }) => ({ key: `${y}-${pad(m)}-${pad(d)} ${pad(hh)}:${pad(mm)}`, ts: zonedToUtc({ y, m, d, hh, mm }, c.tz) }));
}

/**
 * The slot to run now: the latest slot with slot <= now < slot + catchup on an enabled weekday,
 * if its key ("YYYY-MM-DD HH:MM", zone-local) is greater than lastSlotKey. Returns { key, ts } or null.
 */
function dueSlot(now, mailCfg, lastSlotKey) {
  const c = normCfg(mailCfg);
  const catchup = c.catchupMinutes * 60e3;
  const base = zonedParts(now, c.tz);
  const back = Math.min(7, Math.ceil(catchup / 864e5) + 1);
  let best = null;
  for (let off = -back; off <= 0; off++) {
    for (const s of daySlots(base, off, c)) if (s.ts <= now && now < s.ts + catchup && (!best || s.ts > best.ts)) best = s;
  }
  if (!best) return null;
  return best.key > String(lastSlotKey || '') ? best : null;
}

/** Timestamp of the next slot after now (null when the schedule has no valid time or day). */
function nextSlot(now, mailCfg) {
  const c = normCfg(mailCfg);
  const base = zonedParts(now, c.tz);
  for (let off = 0; off <= 8; off++) {
    for (const s of daySlots(base, off, c)) if (s.ts > now) return s.ts;
  }
  return null;
}

// ---------- the lane ----------
const MODES = ['check', 'answers'];
const isMid = (s) => /^M\d+$/.test(String(s || ''));
const firstLine = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
const lastLine = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
const capName = (p) => (p ? p[0].toUpperCase() + p.slice(1) : '');
function isDashCli(tool, input) {
  return /^(Bash|PowerShell)$/.test(String(tool || '')) && /dashboard[\\/]+cli\.js/.test(String((input && input.command) || ''));
}

// Who the mail people are is not written in the dashboard. scripts/mail/lib.js reads it from profiles/index.md
// (the Chrome profile rows the user enabled) and from each person's "## Mail replies" section, and gives rows
// { key (short name), id, ids (bot profile ids), ready, why }. The files are read again every few seconds;
// when they cannot be read the list fails, and a failed list means nobody (never a remembered list).
const PEOPLE_TTL_MS = 3000;
const NOT_ENABLED = 'not an enabled person in profiles/index.md';
function fileLister() {
  let at = 0, got = null;
  const list = () => {
    if (!got || Date.now() - at > PEOPLE_TTL_MS) {
      at = Date.now();
      try { got = { rows: require('../../scripts/mail/lib').mailPeople() }; } catch (e) { got = { error: (e && e.message) || String(e) }; }
    }
    if (got.error) throw new Error(got.error);
    return got.rows;
  };
  list.refresh = () => { got = null; };
  return list;
}

// Pre-check before a scheduled "check" (scripts/mail/precheck.js, no model run): lists the folders, skips the
// routine and learned-noise rows. -> { promise: Promise<{ result: done|judge|stop|error, ... }>, kill() }
const PRECHECK_MAX_MS = 6 * 60e3;
function spawnPrecheck(person) {
  const { spawn } = require('node:child_process');
  let child = null, timer = null;
  const promise = new Promise((resolve) => {
    let out = '', settled = false;
    const end = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    try {
      child = spawn(process.execPath, [path.join(WORKSPACE, 'scripts', 'mail', 'precheck.js'), person], { cwd: WORKSPACE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { end({ result: 'error', why: 'pre-check not started: ' + e.message }); return; }
    timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } end({ result: 'error', why: 'pre-check took longer than ' + PRECHECK_MAX_MS / 60e3 + ' min' }); }, PRECHECK_MAX_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', (e) => end({ result: 'error', why: 'pre-check not started: ' + e.message }));
    child.on('close', (code) => {
      const line = out.trim().split('\n').pop() || '';
      try { end(JSON.parse(line)); } catch { end({ result: 'error', why: `pre-check exit ${code}: ${line.slice(0, 200) || 'no output'}` }); }
    });
  });
  return { promise, kill: () => { try { if (child) child.kill(); } catch { /* gone */ } } };
}

function createMail({ getCfg, db, makeRunner, addEvent, slack, pushState, broadcast, isStopped, isPaused, listPeople, runPrecheck }) {
  const precheckRun = runPrecheck || spawnPrecheck;
  const cfgNow = () => normCfg((getCfg() || {}).mail);
  const stopped = () => !!(isStopped && isStopped());
  const paused = () => !!(isPaused && isPaused());
  const push = () => { if (pushState) pushState(); };
  const lister = listPeople || fileLister();

  let current = null;  // { person, mode, reason, started, phase?: 'precheck', pre?: handle }
  let killReq = false; // STOP hit a running mail run: its remaining tool calls are denied
  let nextCache = null;

  // The mail people right now. people: the short names that may run, in order (by name, or as mail.persons
  // lists them); notReady: [{ person, why }] for enabled people a run cannot start for; error: why the list
  // could not be read (then nobody runs); keyOf(name): short name for a short name or a bot profile id.
  function roster() {
    const c = cfgNow();
    let rows = [], error = null;
    try { rows = (lister() || []).filter((r) => r && PERSON_RE.test(String(r.key || ''))); }
    catch (e) { error = clip(redactString(String((e && e.message) || e)), 300); }
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const alias = new Map();
    for (const r of rows) {
      for (const id of [r.id, ...(Array.isArray(r.ids) ? r.ids : [])]) {
        const k = String(id || '').toLowerCase();
        if (k && !byKey.has(k)) alias.set(k, r.key);
      }
    }
    const people = [], notReady = [];
    for (const k of c.persons || [...byKey.keys()].sort()) {
      const r = byKey.get(k);
      if (r && r.ready) people.push(k);
      else if (r) notReady.push({ person: k, why: clip(redactString(String(r.why || 'not set up for mail')), 300) });
      else if (!error) notReady.push({ person: k, why: NOT_ENABLED });
    }
    const keyOf = (name) => { const k = String(name || '').trim().toLowerCase(); return byKey.has(k) ? k : alias.get(k) || k; };
    const why = (k) => error || (notReady.find((x) => x.person === k) || {}).why
      || (byKey.has(k) ? 'left out by mail.persons in the dashboard config' : NOT_ENABLED);
    return { people, notReady, error, keyOf, why };
  }
  // A name from a caller -> the short name of a mail person, '' for anyone else. The person of the running
  // mail run stays valid until that run ends.
  function whoIs(name, r = roster()) {
    const k = r.keyOf(name);
    return r.people.includes(k) || (current && current.person === k) ? k : '';
  }

  // Queue survives a server restart; entries older than the catch-up window are dropped.
  const queue = [];
  for (const q of db.get('mailQueue', []) || []) {
    if (q && PERSON_RE.test(String(q.person)) && MODES.includes(q.mode) && Date.now() - (q.ts || 0) < cfgNow().catchupMinutes * 60e3) queue.push(q);
  }
  const saveQueue = () => db.set('mailQueue', queue);

  const runner = makeRunner({ onEvent: () => {}, onSession: () => {}, onExit: (done) => onRunExit(done) });

  function personState(person) { return (db.get('mailPersons', {}) || {})[person] || {}; }
  function setPerson(person, patch) {
    const all = db.get('mailPersons', {}) || {};
    all[person] = { ...(all[person] || {}), ...patch };
    db.set('mailPersons', all);
  }
  function settingsPath() {
    const c = cfgNow();
    return c.settingsFile ? path.resolve(WORKSPACE, c.settingsFile) : path.join(WORKSPACE, '.claude', 'settings.mail.json');
  }
  function pendingFor(person) { return (db.get('mailAnswers', []) || []).filter((a) => a.person === person).length; }

  function enqueue(persons, mode, reason) {
    let n = 0;
    for (const person of persons) {
      if (queue.some((q) => q.person === person && q.mode === mode)) continue;
      if (mode === 'check' && current && current.person === person && (current.mode === 'check' || current.mode === 'judge')) continue;
      queue.push({ person, mode, reason: reason || null, ts: Date.now() });
      n++;
    }
    if (n) saveQueue();
    return n;
  }

  function failStart(entry, why) {
    setPerson(entry.person, { lastStart: Date.now(), lastEnd: Date.now(), mode: entry.mode, code: null, timedOut: false, cost: null, ok: false, stopped: false, error: clip(why, 300) });
    addEvent({ kind: 'mail', ok: false, summary: `[mail ${entry.person}] Mail run not started: ${clip(why, 300)}` });
    slack.notify('mail-fail:' + entry.person, `:warning: *Mail run failed* (${entry.person}): ${clip(why, 200)}. Check the dashboard.`, 10 * 60e3);
  }

  // Start the next queued run, if nothing is running and neither STOP nor Pause is on.
  function pump() {
    if (current || runner.running()) return false;
    if (stopped() || paused()) return false;
    let started = false, changed = false;
    while (queue.length && !started) {
      const next = queue.shift(); changed = true;
      const c = cfgNow();
      const r = roster();
      if (!r.people.includes(next.person)) {                                    // no longer a mail person (row switched off, profile file changed)
        addEvent({ kind: 'mail', ok: false, summary: `[mail ${next.person}] Queued mail run dropped: ${r.why(next.person)}` });
        continue;
      }
      if (next.mode === 'answers' && !pendingFor(next.person)) continue;        // already picked up by an earlier run
      if (next.mode === 'check' && c.precheck) { startPrecheck(next); started = true; continue; }
      started = startRun(next, next.mode);
    }
    if (changed) { saveQueue(); push(); }
    return started;
  }

  // The headless model run. mode: check (full listing), judge (rows the pre-check left), answers.
  function startRun(next, mode, started = Date.now()) {
    const c = cfgNow();
    const file = settingsPath();
    // Fail closed: without its settings file a mail run would get the apply session's permissions.
    if (!fs.existsSync(file)) { failStart(next, 'mail settings file not found: ' + file); return false; }
    const args = ['--settings', file];
    if (c.model) args.push('--model', c.model);
    const prompt = `Scheduled mail run for person "${next.person}", mode "${mode}". Read .claude/skills/mail-check/SKILL.md and follow it exactly. ` +
      'Nobody is at the terminal: use the dashboard mail commands from the skill, never ask in the terminal.';
    current = { person: next.person, mode, reason: next.reason || null, started };
    killReq = false;
    try {
      runner.start({ prompt, args, permissionMode: 'dontAsk', maxMs: c.maxMinutes * 60e3,
        env: { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: next.person } });
    } catch (e) {
      current = null;
      failStart(next, e.message);
      return false;
    }
    setPerson(next.person, { lastStart: started, mode, precheck: mode === 'judge' });
    addEvent({ kind: 'mail', summary: `[mail ${next.person}] Mail run started (${mode}${next.reason ? ', ' + next.reason : ''})` });
    return true;
  }

  // Pre-check first (no model run); its result decides whether and how a model run follows.
  function startPrecheck(next) {
    const started = Date.now();
    let pre;
    try { pre = precheckRun(next.person); } catch (e) { pre = { promise: Promise.resolve({ result: 'error', why: e.message }), kill() {} }; }
    current = { person: next.person, mode: 'check', reason: next.reason || null, started, phase: 'precheck', pre };
    killReq = false;
    setPerson(next.person, { lastStart: started, mode: 'check' });
    addEvent({ kind: 'mail', summary: `[mail ${next.person}] Mail pre-check started${next.reason ? ' (' + next.reason + ')' : ''}` });
    Promise.resolve(pre.promise).catch((e) => ({ result: 'error', why: (e && e.message) || String(e) }))
      .then((r) => onPrecheck(next, pre, started, r || {}));
  }

  function onPrecheck(next, pre, started, r) {
    if (!current || current.pre !== pre) return; // killed by STOP meanwhile
    current = null;
    const who = next.person;
    const why = clip(redactString(String(r.why || '')), 300);
    const now = Date.now();
    const secs = Math.max(1, Math.round((now - started) / 1000));
    if (stopped() || paused()) {
      addEvent({ kind: 'mail', summary: `[mail ${who}] Mail pre-check ended (${r.result}) while ${stopped() ? 'STOP' : 'Pause'} is on: no model run` });
      if (r.result === 'judge' && !stopped()) { queue.unshift({ ...next, ts: Date.now() }); saveQueue(); }
      push();
      return;
    }
    if (r.result === 'done') {
      setPerson(who, { lastEnd: now, mode: 'check', code: 0, timedOut: false, cost: 0, ok: true, stopped: false, error: null, precheck: true });
      note({ person: who, text: clip(redactString(String(r.summary || 'nothing to judge (pre-check)')), 1500) });
      addEvent({ kind: 'mail', ok: true, summary: `[mail ${who}] Mail check finished by the pre-check (${secs} s, no model run)` });
    } else if (r.result === 'stop') {
      setPerson(who, { lastEnd: now, mode: 'check', code: null, timedOut: false, cost: 0, ok: false, stopped: false, error: why, precheck: true });
      note({ person: who, text: `Mail check stopped by the pre-check: ${why || 'no reason given'}. The Outlook window was left open; nothing was read or sent. Check the person's Outlook sign-in.`, alert: true });
    } else if (r.result === 'judge') {
      addEvent({ kind: 'mail', summary: `[mail ${who}] Pre-check (${secs} s): ${why || 'rows to judge'} - model run in mode judge` });
      if (startRun(next, 'judge', started)) { push(); return; }
    } else {
      addEvent({ kind: 'mail', ok: false, summary: `[mail ${who}] Pre-check failed (${why || r.result || 'no result'}) - full model check instead` });
      if (startRun(next, 'check', started)) { push(); return; }
    }
    push();
    pump();
  }

  function onRunExit(done) {
    const cur = current; current = null;
    const killed = killReq; killReq = false;
    if (cur) {
      const d = done || {};
      const res = d.result || null;
      const failed = d.code !== 0 || !!d.timedOut || !!(res && res.is_error);
      const cost = res && typeof res.cost === 'number' ? res.cost : null;
      const err = failed ? clip(redactString(String(d.error || (res && res.subtype) || '')), 300) : null;
      const now = Date.now();
      setPerson(cur.person, { lastStart: cur.started, lastEnd: now, mode: cur.mode, code: d.code == null ? null : d.code,
        timedOut: !!d.timedOut, cost, ok: !failed, stopped: killed, error: err });
      const word = !failed ? 'finished' : killed ? 'stopped' : d.timedOut ? 'timed out' : 'failed';
      const mins = Math.max(1, Math.round((now - cur.started) / 60e3));
      addEvent({ kind: 'mail', ok: !failed, summary: `[mail ${cur.person}] Mail run ${word} (${cur.mode}, exit ${d.code}, ${mins} min${cost != null ? ', $' + cost.toFixed(2) : ''})${err && !killed ? ': ' + clip(err, 160) : ''}` });
      if (failed && !killed) {
        slack.notify('mail-fail:' + cur.person, `:warning: *Mail run ${d.timedOut ? 'timed out' : 'failed'}* (${cur.person}, ${cur.mode}, exit ${d.code}). Check the dashboard.`, 10 * 60e3);
      }
    }
    push();
    pump();
  }

  /** 30 s timer: queue all persons when a slot is due (schedule on, no STOP / Pause), then start what is queued. */
  function tick(now = Date.now()) {
    const c = cfgNow();
    if (c.enabled && !stopped() && !paused()) {
      let slot = null;
      try { slot = dueSlot(now, c, db.get('mailLastSlot', '')); } catch { /* bad tz in config */ }
      if (slot) {
        db.set('mailLastSlot', slot.key);
        nextCache = null;
        const r = roster();
        const left = r.error ? ` - ${r.error}` : r.notReady.length ? `; not set up: ${r.notReady.map((x) => `${x.person} (${x.why})`).join(', ')}` : '';
        addEvent({ kind: 'mail', ...(r.people.length ? {} : { ok: false }), summary: clip(`Mail check due (${slot.key}, ${c.tz}): ${r.people.join(', ') || 'nobody is set up for mail'}${left}`, 600) });
        if (!r.people.length) slack.notify('mail-nobody', `:warning: *Mail check skipped* (${slot.key}): nobody is set up for mail. Check the dashboard.`, 6 * 3600e3);
        enqueue(r.people, 'check', 'slot ' + slot.key.slice(11));
        push();
      }
    }
    pump();
  }

  /** Marks the slot that is due right now as done (used when the schedule is switched on: only later slots run). */
  function skipDue(now = Date.now()) {
    try {
      const slot = dueSlot(now, cfgNow(), db.get('mailLastSlot', ''));
      if (slot) db.set('mailLastSlot', slot.key);
      return slot ? slot.key : null;
    } catch { return null; }
  }

  /**
   * Queue runs by hand (dashboard "Check now") or for answers; persons null = everybody on the people list.
   * Works with the schedule off; refused during STOP.
   */
  function run(persons, mode = 'check', reason = 'manual') {
    if (stopped()) return { ok: false, error: 'STOP is active. Press Resume first.' };
    if (!MODES.includes(mode)) return { ok: false, error: 'unknown mode' };
    const r = roster();
    const everybody = persons == null;
    const list = everybody ? r.people : [...new Set((Array.isArray(persons) ? persons : [persons]).map((p) => r.keyOf(p)).filter(Boolean))];
    if (!list.length) {
      return { ok: false, error: everybody ? `nobody is set up for mail${r.error ? ': ' + r.error : ' (node scripts/mail/people.js says why)'}` : 'no person' };
    }
    const bad = list.filter((p) => !r.people.includes(p));
    if (bad.length) return { ok: false, error: 'not a mail person: ' + bad.map((p) => `${clip(p, 40)} (${r.why(p)})`).join(', ') };
    const queued = enqueue(list, mode, reason);
    pump();
    push();
    return { ok: true, queued, held: paused() ? 'paused' : null };
  }

  function status() {
    const c = cfgNow();
    const now = Date.now();
    const sig = JSON.stringify([c.tz, c.times, c.days]);
    if (!nextCache || nextCache.sig !== sig || (nextCache.ts != null && nextCache.ts <= now)) {
      let ts = null;
      try { ts = nextSlot(now, c); } catch { /* bad tz in config */ }
      nextCache = { sig, ts };
    }
    const r = roster();
    const persons = {};
    for (const p of r.people) persons[p] = personState(p);
    return {
      enabled: c.enabled, tz: c.tz, times: c.times.map((t) => `${pad(t.hh)}:${pad(t.mm)}`), days: c.days,
      people: r.people, notReady: r.notReady, peopleError: r.error,
      nextSlot: nextCache.ts,
      held: stopped() ? 'stop' : paused() ? 'pause' : null,
      running: current ? { person: current.person, mode: current.mode, started: current.started, ...(current.phase ? { phase: current.phase } : {}) } : null,
      queue: queue.map((q) => ({ person: q.person, mode: q.mode })),
      persons,
      openCards: db.openQuestions().filter((q) => isMid(q.qid)).length,
      pendingAnswers: (db.get('mailAnswers', []) || []).length,
      lastSlot: db.get('mailLastSlot', null),
    };
  }

  /** New M<n> card (its own counter; never supersedes another card). Returns the M<n>. */
  function ask({ person, text, options }) {
    const r = roster();
    const who = whoIs(person, r);
    if (!who) throw new Error(`unknown person "${clip(String(person || ''), 40)}" (mail people: ${r.people.join(', ') || 'nobody'})`);
    const body = clip(redactString(String(text || '')).trim(), 4000);
    if (!body) throw new Error('empty text');
    let opts = (Array.isArray(options) ? options : []).map((o) => clip(String(o).trim(), 60)).filter(Boolean).slice(0, 6);
    if (!opts.length) opts = ['Send', 'Discard'];
    const n = Number(db.get('mailSeq', 0)) + 1;
    db.set('mailSeq', n);
    const mid = 'M' + n;
    const full = `${mid} (${capName(who)} mail): ${body}`;
    db.addQuestion(mid, full, opts);
    const cards = db.get('mailCards', {}) || {};
    cards[mid] = who;
    db.set('mailCards', cards);
    if (broadcast) broadcast('question', { qid: mid });
    const first = firstLine(full) || mid;
    slack.notify('q:' + mid + ':' + first.slice(0, 40), `:bell: *Claude needs you* - ${first.slice(0, 300)}\nAnswer in the dashboard (Inbox).`, 10 * 60e3);
    addEvent({ kind: 'mail', summary: `[mail ${who}] Asked ${clip(first, 300)}` });
    push();
    return mid;
  }

  /** Mail agent's note for the user: chat message (via "mail"), feed line, that person's last note; alert -> Slack. */
  function note({ person, text, alert }) {
    const who = whoIs(person) || (current ? current.person : '');
    const body = clip(redactString(String(text || '')).trim(), 6000);
    if (!body) throw new Error('empty text');
    const shown = `[mail${who ? ' ' + who : ''}] ${body}`;
    db.addMessage('agent', shown, true, 'mail');
    addEvent({ kind: 'mail', summary: clip(shown, 4000) });
    if (who) setPerson(who, { note: clip(firstLine(body), 300), noteTs: Date.now() });
    if (alert) slack.notify('mail-note:' + who + ':' + body.slice(0, 40), `:email: *Mail${who ? ' (' + capName(who) + ')' : ''}* - ${clip(firstLine(body), 300)}\nSee the dashboard.`, 60e3);
    push();
    return { ok: true, person: who || null };
  }

  /** Answers waiting for the mail agent (peek; `ack` removes). */
  function answers(person) {
    const who = person ? roster().keyOf(person) : null;
    return (db.get('mailAnswers', []) || []).filter((a) => !who || a.person === who);
  }
  function ack(mids) {
    const set = new Set((Array.isArray(mids) ? mids : [mids]).map((m) => String(m || '').trim().toUpperCase()).filter(isMid));
    if (!set.size) return 0;
    const list = db.get('mailAnswers', []) || [];
    const keep = list.filter((a) => !set.has(a.mid));
    db.set('mailAnswers', keep);
    const cards = db.get('mailCards', {}) || {};
    for (const m of set) delete cards[m];
    db.set('mailCards', cards);
    if (keep.length !== list.length) push();
    return list.length - keep.length;
  }

  /** True for an M<n> this lane has handed out (so a chat message "M7 ..." is mail, never the apply agent's). */
  function owns(mid) {
    const s = String(mid || '').toUpperCase();
    return isMid(s) && Number(s.slice(1)) >= 1 && Number(s.slice(1)) <= Number(db.get('mailSeq', 0));
  }

  /**
   * The user answered (or dismissed) an M<n> card. Queues the answer for the mail agent; kick -> run that
   * person in mode "answers" (also with the schedule off; not during STOP). False when the card is no
   * longer known (already handled and acknowledged).
   */
  function onAnswer(q, answer, { kick = false } = {}) {
    const mid = String((q && q.qid) || '').toUpperCase();
    if (!isMid(mid)) return false;
    let who = (db.get('mailCards', {}) || {})[mid] || null;
    if (!who) { const m = /^M\d+ \(([A-Za-z][\w-]*) mail\)/.exec(String((q && q.text) || '')); if (m) who = m[1].toLowerCase(); }
    if (!who) return false;
    const list = (db.get('mailAnswers', []) || []).filter((a) => a.mid !== mid); // a later answer replaces the earlier one
    list.push({ mid, person: who, answer: clip(String(answer == null ? '' : answer).trim(), 2000), ts: Date.now() });
    db.set('mailAnswers', list.slice(-200));
    if (kick && !stopped() && roster().people.includes(who)) { enqueue([who], 'answers', mid); pump(); }
    push();
    return true;
  }

  /** Hook events of a mail run (hook.js posts lane:'mail'): feed lines only; STOP denies its tool calls. */
  function handleHook(body) {
    const p = (body && body.payload) || {};
    const ev = p.hook_event_name || (body && body.event);
    const who = whoIs(body && body.person) || (current ? current.person : '');
    const tag = `[mail${who ? ' ' + who : ''}]`;
    switch (ev) {
      case 'PreToolUse':
        if (isDashCli(p.tool_name, p.tool_input)) return { action: 'none' };
        if (stopped() || killReq) return { action: 'deny', reason: 'STOP pressed in the Mission Control dashboard. End this mail run now: send nothing, change nothing, finish in one line.' };
        return { action: 'none' };
      case 'PostToolUse':
      case 'PostToolUseFailure': {
        const tool = p.tool_name || '';
        if (isDashCli(tool, p.tool_input)) return {};
        const input = redact(p.tool_input || {});
        const resp = p.tool_response;
        const failed = ev === 'PostToolUseFailure' || !!(resp && typeof resp === 'object' && (resp.is_error || resp.isError || resp.interrupted));
        // detail keeps the (redacted) input only: tool output of a mail run is mailbox content
        addEvent({ kind: 'tool', tool, ok: !failed, summary: `${tag} ${summarize(tool, input)}`, detail: clip(JSON.stringify({ input }), 2000) });
        return {};
      }
      case 'Stop': {
        const last = lastLine(redactString(String(p.last_assistant_message || '')));
        addEvent({ kind: 'mail', summary: `${tag} Run ended: ${last ? clip(last, 300) : '(no final message)'}` });
        return {};
      }
      case 'Notification':
        addEvent({ kind: 'mail', summary: `${tag} ${clip(redactString(String(p.message || 'Notification')), 300)}` });
        return {};
      default:
        return {};
    }
  }

  /** STOP: drop the queue and kill the running mail run. */
  function kill() {
    const dropped = queue.length;
    queue.length = 0;
    if (dropped) saveQueue();
    let killed = false;
    if (current && current.phase === 'precheck') { current.pre.kill(); current = null; killed = true; }
    else if (runner.running()) { killReq = true; killed = runner.kill(); }
    if (killed || dropped) {
      addEvent({ kind: 'mail', summary: `Mail lane stopped${killed ? ': running mail run killed' : ''}${dropped ? `${killed ? ',' : ':'} ${dropped} queued run(s) dropped` : ''}` });
      push();
    }
    return killed;
  }

  /** Read the people files again at the next use (after profiles/index.md or a profile file changed). */
  function refreshPeople() { if (typeof lister.refresh === 'function') lister.refresh(); }

  return { tick, run, status, ask, note, answers, ack, onAnswer, handleHook, kill, skipDue, owns, refreshPeople, runner };
}

module.exports = { zonedParts, zonedToUtc, dueSlot, nextSlot, createMail };
