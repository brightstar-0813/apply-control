'use strict';
// Mail lane (lib/mail.js + its server / hook / cli parts). No claude process is ever started here:
// the server's mail runner is replaced by a fake, the runner unit tests use a fake spawn.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'bbdash-mail-'));
const PORT = 19000 + Math.floor(Math.random() * 1000);
const SETTINGS = path.join(DATA, 'settings.mail.json');
process.env.BIDBOT_DASH_DATA = DATA;
fs.writeFileSync(SETTINGS, '{}');
fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ port: PORT, runner: { enabled: false }, slack: { enabled: false }, mail: { settingsFile: SETTINGS, precheck: false } }));

// server.js takes createRunner from the module at load: swap the "Mail run" instance for a fake.
const runnerMod = require('../lib/runner');
const realCreateRunner = runnerMod.createRunner;
const mailRuns = []; // every start() of the mail runner
let fake = null;
function fakeMailRunner(opts) {
  let active = null;
  fake = {
    opts, kills: 0,
    start(o) {
      if (active) throw new Error('A mail run is already active');
      active = { pid: 4242, started: Date.now() };
      mailRuns.push(o);
      return active;
    },
    kill() { if (!active) return false; fake.kills++; return true; },
    running() { return !!active; },
    status() { return active ? { running: true, ...active } : { running: false, last: null }; },
    // test only: the process exits
    end(code = 0, extra = {}) { const run = active; active = null; opts.onExit({ ...run, ended: Date.now(), code, error: null, ...extra }); },
  };
  return fake;
}
runnerMod.createRunner = (opts) => (opts.label === 'Mail run' ? fakeMailRunner(opts) : realCreateRunner(opts));

// Who the mail people are is read from profiles/index.md and the profile files (scripts/mail/lib.js).
// Temp copies stand in for them: Avash and Lewis enabled, as on the real machine; Dana is a made-up third person.
const MH = require('../../scripts/mail/test/helpers');
const PEOPLE = MH.setup();
test.after(() => PEOPLE.cleanup());

const { zonedParts, zonedToUtc, dueSlot, nextSlot, createMail } = require('../lib/mail');

const NY = 'America/New_York';
const CFG = { enabled: true, tz: NY, times: ['09:00', '13:00', '17:00'], days: [1, 2, 3, 4, 5], persons: ['avash', 'lewis'], catchupMinutes: 120 };
const utc = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- schedule (all inputs are UTC instants: the server's own zone plays no part) ----------

test('zonedParts / zonedToUtc: Eastern wall clock, both ways, across DST', () => {
  assert.deepEqual(zonedParts(utc(2026, 3, 9, 13, 0), NY), { y: 2026, m: 3, d: 9, hh: 9, mm: 0, ss: 0, dow: 1 });   // EDT
  assert.deepEqual(zonedParts(utc(2026, 1, 15, 5, 0), NY), { y: 2026, m: 1, d: 15, hh: 0, mm: 0, ss: 0, dow: 4 });  // midnight is 0, not 24
  assert.equal(zonedParts(utc(2026, 3, 8, 3, 30), NY).d, 7);                                                        // still Saturday evening there
  assert.equal(zonedToUtc({ y: 2026, m: 3, d: 6, hh: 9, mm: 0 }, NY), utc(2026, 3, 6, 14, 0));   // EST  (UTC-5)
  assert.equal(zonedToUtc({ y: 2026, m: 3, d: 9, hh: 9, mm: 0 }, NY), utc(2026, 3, 9, 13, 0));   // EDT  (UTC-4)
  assert.equal(zonedToUtc({ y: 2026, m: 10, d: 30, hh: 17, mm: 0 }, NY), utc(2026, 10, 30, 21, 0));
  assert.equal(zonedToUtc({ y: 2026, m: 11, d: 2, hh: 17, mm: 0 }, NY), utc(2026, 11, 2, 22, 0));
  assert.equal(zonedToUtc({ y: 2026, m: 3, d: 8, hh: 2, mm: 30 }, NY), utc(2026, 3, 8, 7, 30));  // 02:30 does not exist that night -> 03:30 EDT
  const amb = zonedParts(zonedToUtc({ y: 2026, m: 11, d: 1, hh: 1, mm: 30 }, NY), NY);           // 01:30 happens twice: either one is 01:30
  assert.deepEqual([amb.d, amb.hh, amb.mm], [1, 1, 30]);
  assert.equal(zonedToUtc({ y: 2026, m: 7, d: 1, hh: 9, mm: 0 }, 'America/Los_Angeles'), utc(2026, 7, 1, 16, 0));
  for (const ts of [utc(2026, 3, 8, 6, 59), utc(2026, 3, 8, 7, 0), utc(2026, 11, 1, 5, 59), utc(2026, 11, 1, 6, 0), utc(2026, 6, 15, 12, 34)]) {
    const p = zonedParts(ts, NY);
    assert.equal(zonedParts(zonedToUtc(p, NY), NY).hh, p.hh);
  }
});

test('dueSlot: weekday filter, catch-up window, key ordering', () => {
  // Monday 9 March 2026, EDT: 09:00 ET = 13:00Z
  assert.equal(dueSlot(utc(2026, 3, 9, 12, 59), CFG, ''), null);                                   // 08:59 ET
  assert.deepEqual(dueSlot(utc(2026, 3, 9, 13, 0), CFG, ''), { key: '2026-03-09 09:00', ts: utc(2026, 3, 9, 13, 0) });
  assert.equal(dueSlot(utc(2026, 3, 9, 14, 59), CFG, '').key, '2026-03-09 09:00');                 // 10:59 ET: still inside catch-up
  assert.equal(dueSlot(utc(2026, 3, 9, 15, 0), CFG, ''), null);                                    // 11:00 ET: missed, wait for 13:00
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), CFG, '').key, '2026-03-09 13:00');
  assert.equal(dueSlot(utc(2026, 3, 9, 21, 0), CFG, '').key, '2026-03-09 17:00');
  // already ran -> not again; an older key lets a newer slot through; a newer key blocks
  assert.equal(dueSlot(utc(2026, 3, 9, 13, 30), CFG, '2026-03-09 09:00'), null);
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), CFG, '2026-03-09 09:00').key, '2026-03-09 13:00');
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), CFG, '2026-03-06 17:00').key, '2026-03-09 13:00');
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), CFG, '2026-03-09 17:00'), null);
  // two slots inside a long catch-up window: the latest one, once
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), { ...CFG, catchupMinutes: 300 }, '').key, '2026-03-09 13:00');
  // weekend: nothing, also not Friday's 17:00 on Saturday morning
  assert.equal(dueSlot(utc(2026, 3, 7, 14, 30), CFG, ''), null);  // Sat 09:30 EST
  assert.equal(dueSlot(utc(2026, 3, 8, 13, 30), CFG, ''), null);  // Sun 09:30 EDT
  assert.equal(dueSlot(utc(2026, 3, 7, 14, 30), { ...CFG, days: [0, 6] }, '').key, '2026-03-07 09:00');
  // Friday 21:30 EDT is already Saturday in UTC: key and weekday are the Eastern ones
  assert.equal(dueSlot(utc(2026, 6, 13, 0, 30), { ...CFG, times: ['21:00'] }, ''), null);                    // Fri 20:30 EDT: not yet
  assert.equal(dueSlot(utc(2026, 6, 13, 1, 30), { ...CFG, times: ['21:00'] }, '').key, '2026-06-12 21:00');  // Fri 21:30 EDT
  // times as "H:MM" or already parsed { hh, mm } (the lane hands on a normalised config)
  assert.equal(dueSlot(utc(2026, 3, 9, 13, 0), { ...CFG, times: ['9:00'] }, '').key, '2026-03-09 09:00');
  assert.equal(dueSlot(utc(2026, 3, 9, 17, 5), { ...CFG, times: [{ hh: 13, mm: 0 }, { hh: 9, mm: 0 }] }, '').key, '2026-03-09 13:00');
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), { ...CFG, times: [{ hh: 9, mm: 5 }] }), utc(2026, 3, 9, 13, 5));
  // bad or empty schedule never fires
  assert.equal(dueSlot(utc(2026, 3, 9, 13, 0), { ...CFG, times: [] }, ''), null);
  assert.equal(dueSlot(utc(2026, 3, 9, 13, 0), { ...CFG, times: ['25:00', 'x'] }, ''), null);
  assert.equal(dueSlot(utc(2026, 3, 9, 13, 0), { ...CFG, days: [] }, ''), null);
});

test('dueSlot: the weeks DST changes (March and November 2026)', () => {
  // DST starts Sunday 8 March: Friday is EST (09:00 = 14:00Z), Monday is EDT (09:00 = 13:00Z)
  assert.equal(dueSlot(utc(2026, 3, 6, 13, 59), CFG, ''), null);
  assert.deepEqual(dueSlot(utc(2026, 3, 6, 14, 0), CFG, ''), { key: '2026-03-06 09:00', ts: utc(2026, 3, 6, 14, 0) });
  assert.deepEqual(dueSlot(utc(2026, 3, 6, 22, 0), CFG, ''), { key: '2026-03-06 17:00', ts: utc(2026, 3, 6, 22, 0) });
  assert.equal(dueSlot(utc(2026, 3, 9, 12, 59), CFG, '2026-03-06 17:00'), null);
  assert.deepEqual(dueSlot(utc(2026, 3, 9, 13, 0), CFG, '2026-03-06 17:00'), { key: '2026-03-09 09:00', ts: utc(2026, 3, 9, 13, 0) });
  assert.deepEqual(dueSlot(utc(2026, 3, 9, 21, 0), CFG, ''), { key: '2026-03-09 17:00', ts: utc(2026, 3, 9, 21, 0) });
  // DST ends Sunday 1 November: Friday is EDT (09:00 = 13:00Z), Monday is EST (09:00 = 14:00Z)
  assert.deepEqual(dueSlot(utc(2026, 10, 30, 13, 0), CFG, ''), { key: '2026-10-30 09:00', ts: utc(2026, 10, 30, 13, 0) });
  assert.deepEqual(dueSlot(utc(2026, 10, 30, 21, 0), CFG, ''), { key: '2026-10-30 17:00', ts: utc(2026, 10, 30, 21, 0) });
  assert.equal(dueSlot(utc(2026, 11, 2, 13, 59), CFG, '2026-10-30 17:00'), null);                  // 08:59 EST
  assert.deepEqual(dueSlot(utc(2026, 11, 2, 14, 0), CFG, '2026-10-30 17:00'), { key: '2026-11-02 09:00', ts: utc(2026, 11, 2, 14, 0) });
  assert.deepEqual(dueSlot(utc(2026, 11, 2, 22, 0), CFG, ''), { key: '2026-11-02 17:00', ts: utc(2026, 11, 2, 22, 0) });
  // the changeover Sundays themselves: no slot
  assert.equal(dueSlot(utc(2026, 3, 8, 13, 5), CFG, ''), null);
  assert.equal(dueSlot(utc(2026, 11, 1, 14, 5), CFG, ''), null);
});

test('nextSlot: later today, over the weekend, across DST, none', () => {
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), CFG), utc(2026, 3, 9, 13, 0));     // Mon 08:00 EDT -> 09:00
  assert.equal(nextSlot(utc(2026, 3, 9, 13, 0), CFG), utc(2026, 3, 9, 17, 0));     // exactly 09:00 -> 13:00 (strictly later)
  assert.equal(nextSlot(utc(2026, 3, 9, 21, 1), CFG), utc(2026, 3, 10, 13, 0));    // after 17:00 -> Tuesday 09:00
  assert.equal(nextSlot(utc(2026, 3, 6, 22, 0), CFG), utc(2026, 3, 9, 13, 0));     // Fri 17:00 EST -> Mon 09:00 EDT
  assert.equal(nextSlot(utc(2026, 3, 7, 15, 0), CFG), utc(2026, 3, 9, 13, 0));     // Saturday -> Monday
  assert.equal(nextSlot(utc(2026, 10, 30, 21, 30), CFG), utc(2026, 11, 2, 14, 0)); // Fri 17:30 EDT -> Mon 09:00 EST
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), { ...CFG, times: ['17:00', '09:00'] }), utc(2026, 3, 9, 13, 0)); // order in the config is free
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), { ...CFG, days: [3] }), utc(2026, 3, 11, 13, 0));                // Wednesdays only
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), { ...CFG, times: [] }), null);
  assert.equal(nextSlot(utc(2026, 3, 9, 12, 0), { ...CFG, days: [] }), null);
});

test('schedule does not depend on the server time zone (TZ = Pacific / India)', () => {
  const args = [utc(2026, 11, 2, 14, 0), utc(2026, 3, 6, 22, 0)];
  const here = [dueSlot(args[0], CFG, ''), nextSlot(args[1], CFG), zonedToUtc({ y: 2026, m: 11, d: 2, hh: 9, mm: 0 }, NY)];
  assert.deepEqual(here, [{ key: '2026-11-02 09:00', ts: utc(2026, 11, 2, 14, 0) }, utc(2026, 3, 9, 13, 0), utc(2026, 11, 2, 14, 0)]);
  const code = `const m = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'mail.js'))}); const c = ${JSON.stringify(CFG)};` +
    `console.log(JSON.stringify([m.dueSlot(${args[0]}, c, ''), m.nextSlot(${args[1]}, c), m.zonedToUtc({ y: 2026, m: 11, d: 2, hh: 9, mm: 0 }, c.tz)]));`;
  for (const tz of ['America/Los_Angeles', 'Asia/Kolkata']) { // Windows ignores TZ; there the machine's own zone is what gets tested
    const r = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(r.stdout), here, tz);
  }
});

// ---------- lib/runner.js: the options the mail lane uses ----------

function fakeProc(pid = 4321) {
  const p = new EventEmitter();
  p.pid = pid;
  p.stdout = new EventEmitter(); p.stdout.setEncoding = () => {};
  p.stderr = new EventEmitter(); p.stderr.setEncoding = () => {};
  p.kill = () => { p.killed = true; };
  return p;
}
function runnerRig(extra = {}) {
  const calls = [], events = [], exits = [], sessions = [];
  const proc = fakeProc(extra.pid === undefined ? 4321 : extra.pid);
  const cfg = { runner: { claudePath: process.execPath, permissionMode: 'auto', cwd: DATA } };
  const runner = realCreateRunner({ cfg, onEvent: (e) => events.push(e), onSession: (s) => sessions.push(s), onExit: (d) => exits.push(d),
    spawnFn: (exe, args, opts) => { calls.push({ exe, args, opts }); return exe === 'taskkill' ? fakeProc(1) : proc; }, ...(extra.opts || {}) });
  return { runner, proc, calls, events, exits, sessions };
}

test('runner: main instance is unchanged (args, env, feed text, result)', () => {
  const { runner, proc, calls, events, exits, sessions } = runnerRig();
  const info = runner.start({ prompt: 'hello', resume: 'abcdef123456' });
  assert.equal(info.pid, 4321);
  assert.equal(calls[0].exe, process.execPath);
  assert.deepEqual(calls[0].args, ['-p', 'hello', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--resume', 'abcdef123456']);
  assert.equal(calls[0].opts.env.BIDBOT_DASH_RUNNER, '1');
  assert.equal(calls[0].opts.cwd, DATA);
  assert.equal(events[0].summary, 'Headless run started (resume abcdef12): hello');
  assert.ok(runner.running());
  assert.throws(() => runner.start({ prompt: 'again' }), /headless run is already active/);
  proc.stdout.emit('data', '{"type":"system","subtype":"init","session_id":"sess-1"}\n{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.42}\n');
  proc.emit('exit', 0);
  assert.deepEqual(sessions, ['sess-1']);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].code, 0);
  assert.equal(exits[0].session, 'sess-1');
  assert.deepEqual(exits[0].result, { is_error: false, subtype: 'success', cost: 0.42 });
  assert.equal(exits[0].timedOut, undefined);
  assert.equal(events[1].summary, 'Headless run ended (exit 0)');
  assert.equal(events[1].ok, true);
  assert.ok(!runner.running());
  assert.equal(runner.kill(), false);
});

test('runner: mail instance - extra args, env merge, permission mode, label, watchdog', async () => {
  const before = process.env.BIDBOT_DASH_RUNNER;
  process.env.BIDBOT_DASH_RUNNER = '1'; // as if the dashboard itself had been started from a headless run
  try {
    const { runner, proc, calls, events, exits } = runnerRig({ opts: { label: 'Mail run', baseEnv: { BIDBOT_DASH_RUNNER: null } } });
    runner.start({ prompt: 'mail', args: ['--settings', 'S.json', '--model', 'm1'], permissionMode: 'dontAsk', maxMs: 30,
      env: { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: 'avash' } });
    assert.deepEqual(calls[0].args, ['-p', 'mail', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk', '--settings', 'S.json', '--model', 'm1']);
    const env = calls[0].opts.env;
    assert.ok(!('BIDBOT_DASH_RUNNER' in env), 'mail runs are not marked as the dashboard\'s main headless run');
    assert.equal(env.BIDBOT_MAIL_RUN, '1');
    assert.equal(env.BIDBOT_MAIL_PERSON, 'avash');
    assert.equal(env.BIDBOT_DASH_DATA, DATA); // the rest of the environment is passed on
    assert.equal(events[0].summary, 'Mail run started: mail');
    assert.throws(() => runner.start({ prompt: 'x' }), /mail run is already active/);
    await sleep(120); // watchdog (30 ms) fires
    if (process.platform === 'win32') assert.deepEqual(calls[1] && [calls[1].exe, calls[1].args.slice(0, 2)], ['taskkill', ['/PID', '4321']]);
    else assert.equal(proc.killed, true);
    assert.equal(exits.length, 0); // the run ends when the process does
    proc.stderr.emit('data', 'killed');
    proc.emit('exit', 1);
    assert.equal(exits[0].timedOut, true);
    assert.equal(exits[0].code, 1);
    assert.equal(events[1].summary, 'Mail run ended (exit 1) - timed out: killed');
    assert.equal(events[1].ok, false);
    assert.ok(!runner.running());
  } finally {
    if (before === undefined) delete process.env.BIDBOT_DASH_RUNNER; else process.env.BIDBOT_DASH_RUNNER = before;
  }
});

test('runner: no watchdog without maxMs; a failed spawn ends the run', async () => {
  const a = runnerRig();
  a.runner.start({ prompt: 'p' });
  await sleep(60);
  assert.equal(a.calls.length, 1);
  a.proc.emit('exit', 0);
  assert.equal(a.exits[0].timedOut, undefined);
  const b = runnerRig({ pid: null });
  b.runner.start({ prompt: 'p' });
  b.proc.emit('error', new Error('spawn ENOENT'));
  assert.equal(b.exits.length, 1);
  assert.equal(b.exits[0].code, -1);
  assert.match(b.exits[0].error, /ENOENT/);
  assert.ok(!b.runner.running());
});

// ---------- hook.js: lane marking ----------

test('hook.js marks mail runs lane:"mail" and never headless', async () => {
  const bodies = [];
  const cap = http.createServer((req, res) => {
    let s = ''; req.on('data', (c) => { s += c; });
    req.on('end', () => { bodies.push(JSON.parse(s)); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
  });
  await new Promise((r) => cap.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbdash-cap-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ port: cap.address().port, hookToken: 'tok', setupToken: 'x' }));
  const run = (env) => new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'hook.js')], { env: { ...process.env, BIDBOT_DASH_RUNNER: '', BIDBOT_MAIL_RUN: '', BIDBOT_MAIL_PERSON: '', ...env, BIDBOT_DASH_DATA: dir } });
    c.on('close', resolve);
    c.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 'x', tool_name: 'Read', tool_input: {} }));
  });
  try {
    await run({ BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: 'lewis', BIDBOT_DASH_RUNNER: '1' });
    await run({ BIDBOT_DASH_RUNNER: '1' });
    await run({});
  } finally { cap.close(); }
  assert.equal(bodies.length, 3);
  assert.deepEqual([bodies[0].lane, bodies[0].person, bodies[0].headless], ['mail', 'lewis', false]);
  assert.deepEqual([bodies[1].lane, bodies[1].headless], [undefined, true]);
  assert.deepEqual([bodies[2].lane, bodies[2].headless], [undefined, false]);
});

// ---------- the lane inside the server ----------

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, agent: false,
      headers: { 'X-BB': '1', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; });
      res.on('end', () => { let j = s; try { j = JSON.parse(s); } catch { /* text */ } resolve({ status: res.statusCode, body: j, headers: res.headers }); });
    });
    r.on('error', reject); r.end(data || undefined);
  });
}
const CLEAN = { BIDBOT_DASH_RUNNER: '', BIDBOT_MAIL_RUN: '', BIDBOT_MAIL_PERSON: '' };
function runHook(payload, extraEnv = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'hook.js')], { env: { ...process.env, ...CLEAN, BIDBOT_DASH_DATA: DATA, ...extraEnv } });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => resolve(out ? JSON.parse(out) : null));
    c.stdin.end(JSON.stringify(payload));
  });
}
const mailHook = (payload, person = 'avash') => runHook({ session_id: 'mail-s9', transcript_path: path.join(DATA, 'mail.jsonl'), ...payload }, { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: person });
function runCli(args, extraEnv = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'cli.js'), ...args], { env: { ...process.env, ...CLEAN, BIDBOT_DASH_DATA: DATA, ...extraEnv } });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

// ---------- who the mail people are (createMail with a people list and a store of its own) ----------

function laneWith(rows, mailCfg = {}, runPrecheck) {
  const store = new Map(), events = [], pings = [], runs = [], msgs = [];
  let active = false, onExit = null;
  const db = {
    get: (k, dflt) => (store.has(k) ? store.get(k) : dflt), set: (k, v) => { store.set(k, v); },
    openQuestions: () => [], addQuestion: () => {}, addMessage: (...a) => msgs.push(a),
  };
  const lane = createMail({
    getCfg: () => ({ mail: { ...CFG, persons: null, settingsFile: SETTINGS, precheck: false, ...mailCfg } }), db, runPrecheck,
    makeRunner: (o) => { onExit = o.onExit; return { start(x) { active = true; runs.push(x); }, running: () => active, kill: () => false, status: () => ({ running: active }) }; },
    addEvent: (e) => events.push(e), slack: { notify: (...a) => pings.push(a) },
    listPeople: () => { if (rows.error) throw new Error(rows.error); return rows.list; },
  });
  return { lane, events, pings, runs, msgs, store, end: (code = 0) => { active = false; onExit({ code }); } };
}

test('mail pre-check: done ends the check without a model run, judge / error start one, stop alerts, STOP kills it', async () => {
  const rows = { list: [{ key: 'avash', id: 'a', ids: ['a'], ready: true }, { key: 'lewis', id: 'l', ids: ['l'], ready: true }] };
  const results = { avash: [], lewis: [] }, killed = [];
  const fake = (person) => { let res; const promise = new Promise((r) => { res = r; }); results[person].push(res); return { promise, kill: () => killed.push(person) }; };
  const L = laneWith(rows, { precheck: true }, fake);
  const flush = () => sleep(5);

  assert.equal(L.lane.run(null).ok, true);
  assert.equal(L.lane.status().running.phase, 'precheck');
  assert.equal(L.runs.length, 0);
  results.avash[0]({ result: 'done', summary: 'Avash mail: 5 new - nothing to judge' });
  await flush();
  assert.equal(L.runs.length, 0, 'no model run after done');
  assert.equal(L.store.get('mailPersons').avash.ok, true);
  assert.equal(L.store.get('mailPersons').avash.cost, 0);
  assert.match(L.msgs.at(-1)[1], /nothing to judge/);
  // lewis is next: judge -> model run in mode judge
  assert.equal(L.lane.status().running.person, 'lewis');
  results.lewis[0]({ result: 'judge', left: 2, why: '2 of 9 new rows to judge' });
  await flush();
  assert.equal(L.runs.length, 1);
  assert.match(L.runs[0].prompt, /person "lewis", mode "judge"/);
  assert.equal(L.lane.status().running.mode, 'judge');
  L.end();

  // error -> the full model check; stop -> alert, no model run
  L.lane.run(['avash']);
  results.avash[1]({ result: 'error', why: 'no new Outlook window appeared' });
  await flush();
  assert.match(L.runs[1].prompt, /mode "check"/);
  L.end();
  L.lane.run(['lewis']);
  results.lewis[1]({ result: 'stop', why: 'the Outlook window shows another mailbox' });
  await flush();
  assert.equal(L.runs.length, 2);
  assert.equal(L.store.get('mailPersons').lewis.ok, false);
  assert.ok(L.pings.some((p) => /Lewis/.test(p[1])), 'stop alerts on Slack');

  // STOP during a pre-check kills it; its late result starts nothing; "answers" runs never pre-check
  L.lane.run(['avash']);
  assert.equal(L.lane.kill(), true);
  assert.deepEqual(killed, ['avash']);
  results.avash[2]({ result: 'judge', left: 1 });
  await flush();
  assert.equal(L.runs.length, 2);
  assert.equal(L.lane.status().running, null);
});

test('mail people: the people list decides, mail.persons only narrows and orders it, no list means nobody', () => {
  const row = (key, ready = true, why = '') => ({ key, id: key + '-x', ids: [key + '-x', key + '-de'], ready, why });
  const NOT_SET = 'the Mailbox row under "## Mail replies" is not set';
  const NOT_ENABLED = 'not an enabled person in profiles/index.md';
  const rows = { list: [row('lewis'), row('avash'), row('dana', false, NOT_SET)] };

  let L = laneWith(rows);
  let st = L.lane.status();
  assert.deepEqual(st.people, ['avash', 'lewis']); // by name, whatever the order of the rows
  assert.deepEqual(st.notReady, [{ person: 'dana', why: NOT_SET }]);
  assert.equal(st.peopleError, null);
  assert.deepEqual(Object.keys(st.persons), ['avash', 'lewis']);
  assert.deepEqual(L.lane.run(['dana']), { ok: false, error: `not a mail person: dana (${NOT_SET})` });
  assert.deepEqual(L.lane.run(['carlos']), { ok: false, error: `not a mail person: carlos (${NOT_ENABLED})` });
  assert.throws(() => L.lane.ask({ person: 'dana', text: 'x' }), /unknown person "dana" \(mail people: avash, lewis\)/);
  assert.equal(L.runs.length, 0);
  // a bot profile id names its person; no name at all = everybody on the list
  assert.equal(L.lane.run(['LEWIS-de']).ok, true);
  assert.equal(L.runs[0].env.BIDBOT_MAIL_PERSON, 'lewis');
  assert.equal(L.lane.run(null).queued, 1); // avash; lewis is the running check
  // somebody who stops being a mail person while queued is dropped, and the feed says why
  rows.list = [row('lewis')];
  L.end();
  assert.equal(L.runs.length, 1);
  assert.ok(L.events.some((e) => e.ok === false && e.summary === `[mail avash] Queued mail run dropped: ${NOT_ENABLED}`));
  // a due slot queues the people who are ready and names the ones who are not
  rows.list = [row('lewis'), row('avash'), row('dana', false, 'the profile file is missing')];
  L.lane.tick(utc(2027, 3, 1, 14, 5)); // Monday 09:05 EST
  assert.ok(L.events.some((e) => e.ok === undefined && e.summary === 'Mail check due (2027-03-01 09:00, America/New_York): avash, lewis; not set up: dana (the profile file is missing)'));
  assert.equal(L.runs.length, 2);
  assert.equal(L.runs[1].env.BIDBOT_MAIL_PERSON, 'avash');
  assert.deepEqual(L.pings, []);

  // mail.persons in the dashboard config: narrows and orders, never adds anybody
  L = laneWith(rows, { persons: ['lewis', 'Zed', 'dana', 'avash', 'lewis'] });
  st = L.lane.status();
  assert.deepEqual(st.people, ['lewis', 'avash']);
  assert.deepEqual(st.notReady, [{ person: 'zed', why: NOT_ENABLED }, { person: 'dana', why: 'the profile file is missing' }]);
  L = laneWith(rows, { persons: ['lewis'] });
  assert.deepEqual([L.lane.status().people, L.lane.status().notReady], [['lewis'], []]);
  assert.deepEqual(L.lane.run(['avash']), { ok: false, error: 'not a mail person: avash (left out by mail.persons in the dashboard config)' });
  assert.equal(L.lane.run(null).queued, 1);
  assert.equal(L.runs[0].env.BIDBOT_MAIL_PERSON, 'lewis');

  // nobody enabled
  L = laneWith({ list: [] });
  assert.deepEqual([L.lane.status().people, L.lane.status().peopleError], [[], null]);
  assert.deepEqual(L.lane.run(null), { ok: false, error: 'nobody is set up for mail (node scripts/mail/people.js says why)' });

  // the list cannot be read (no profiles/index.md): nobody, also when the config names people
  for (const persons of [null, ['avash', 'lewis']]) {
    L = laneWith({ error: 'C:/x/profiles/index.md is missing: it says who is enabled (CLAUDE.md rule 1), so nobody is' }, { persons });
    st = L.lane.status();
    assert.deepEqual([st.people, st.notReady], [[], []]);
    assert.match(st.peopleError, /index\.md is missing/);
    assert.match(L.lane.run(null).error, /^nobody is set up for mail: .*index\.md is missing/);
    assert.match(L.lane.run(['avash']).error, /^not a mail person: avash \(.*index\.md is missing/);
    assert.throws(() => L.lane.ask({ person: 'avash', text: 'x' }), /unknown person "avash" \(mail people: nobody\)/);
    L.lane.tick(utc(2027, 3, 1, 14, 5));
    assert.equal(L.runs.length, 0);
    assert.ok(L.events.some((e) => e.ok === false && /^Mail check due \(2027-03-01 09:00, America\/New_York\): nobody is set up for mail - .*index\.md is missing/.test(e.summary)));
    assert.deepEqual(L.pings.map((p) => p[0]), ['mail-nobody']);
  }
});

test('mail lane in the server', async (t) => {
  const { server, db, runner, mail } = require('../server');
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  t.after(() => server.close());
  const cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'));
  const setup = await req('POST', '/api/setup', { token: cfg.setupToken, password: 'longenough1' });
  assert.equal(setup.status, 200);
  const A = { Cookie: setup.headers['set-cookie'][0].split(';')[0] };
  const H = { 'X-Hook-Token': cfg.hookToken };

  const state = async () => (await req('GET', '/api/state', null, A)).body;
  const feed = async () => (await req('GET', '/api/events?limit=500', null, A)).body;
  const has = (list, re, kind) => list.some((e) => re.test(e.summary || '') && (!kind || e.kind === kind));
  const answersOf = async (person) => (await req('GET', '/cli/mail-answers' + (person ? '?person=' + person : ''), null, H)).body.answers;
  const slim = (list) => list.map((a) => [a.mid, a.person, a.answer]);
  const ask = async (person, text, options) => (await req('POST', '/cli/mail-ask', { person, text, options }, H)).body.mid;
  const card = async (qid) => (await state()).openQuestions.find((q) => q.qid === qid);
  const control = (action) => req('POST', '/api/control', { action }, A);
  const MAIN_T = path.join(DATA, 'main.jsonl');
  fs.writeFileSync(MAIN_T, '');
  const mainPre = { hook_event_name: 'PreToolUse', session_id: 's1', transcript_path: MAIN_T, tool_name: 'Read', tool_input: { file_path: 'C:/x' } };
  const mailPre = { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'C:/mail' } };

  await t.test('defaults: schedule off, both persons, own runner instance', async () => {
    const st = await state();
    assert.equal(st.mail.enabled, false);
    assert.deepEqual(st.mail.people, ['avash', 'lewis']); // the enabled rows of profiles/index.md, not a list in the dashboard
    assert.deepEqual([st.mail.notReady, st.mail.peopleError], [[], null]);
    assert.deepEqual(st.mail.times, ['09:00', '13:00', '17:00']);
    assert.deepEqual(st.mail.days, [1, 2, 3, 4, 5]);
    assert.equal(st.mail.tz, NY);
    assert.equal(st.mail.running, null);
    assert.deepEqual(st.mail.queue, []);
    assert.equal(st.mail.held, null);
    assert.ok(st.mail.nextSlot > Date.now() && st.mail.nextSlot < Date.now() + 4 * 864e5);
    assert.equal((await req('GET', '/api/mail')).status, 401);
    assert.equal((await req('GET', '/api/mail', null, A)).body.enabled, false);
    assert.equal((await req('GET', '/cli/mail-state')).status, 401);
    assert.equal((await req('GET', '/cli/mail-state', null, H)).body.enabled, false);
    assert.equal((await req('POST', '/cli/mail-ask', { person: 'avash', text: 'x' })).status, 401);
    assert.ok(fake, 'server created the mail runner through createRunner');
    assert.equal(fake.opts.label, 'Mail run');
    assert.deepEqual(fake.opts.baseEnv, { BIDBOT_DASH_RUNNER: null });
    assert.equal(mail.runner, fake);
    // schedule off: a due slot starts nothing
    mail.tick(utc(2027, 3, 1, 14, 5)); // Monday 09:05 EST
    assert.equal(mailRuns.length, 0);
    assert.deepEqual((await state()).mail.queue, []);
  });

  await t.test('mail hook events only write feed lines: session, transcript, busy, status, messages, cards untouched', async () => {
    assert.equal(await runHook(mainPre), null);
    await req('POST', '/cli/status', { text: 'Avash - Dice - #24 Acme' }, H);
    await req('POST', '/cli/say', { text: 'Q1: hybrid ok? Reply "Q1 Yes" or "Q1 No".' }, H);
    await runHook({ hook_event_name: 'Stop', session_id: 's1', transcript_path: MAIN_T, last_assistant_message: 'Done.' });
    assert.equal((await req('POST', '/api/messages', { text: 'skip #24' }, A)).body.mail, undefined);
    const before = await state();
    assert.deepEqual([before.session, before.busy, before.pendingMessages, before.openQuestions.map((q) => q.qid)], ['s1', false, 1, ['Q1']]);
    const msgsBefore = (await req('GET', '/api/messages', null, A)).body.length;

    assert.equal(await mailHook({ hook_event_name: 'SessionStart', source: 'startup' }), null);
    assert.equal(await mailHook({ hook_event_name: 'UserPromptSubmit', prompt: 'Scheduled mail run for person "avash", mode "check".' }), null);
    assert.equal(await mailHook(mailPre), null);
    assert.equal(await mailHook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'C:/mail' }, tool_response: 'SECRET-MAIL-BODY' }), null);
    assert.equal(await mailHook({ hook_event_name: 'Stop', last_assistant_message: 'Checked 3 mails.\nQ9: go? Reply "Q9 yes".' }), null);

    const after = await state();
    assert.equal(after.session, 's1');
    assert.equal(db.get('transcript'), MAIN_T);
    assert.equal(after.busy, false);                        // a main-lane tool call would have set it
    assert.equal(after.lastEventTs, before.lastEventTs);    // the apply agent's idle clock
    assert.equal(after.status, before.status);
    assert.equal(after.statusTs, before.statusTs);
    assert.equal(after.pendingMessages, 1);                 // not delivered into the mail run
    assert.deepEqual(after.openQuestions.map((q) => q.qid), ['Q1']); // Q1 not closed by the mail prompt, no Q9 card
    assert.equal((await req('GET', '/api/messages', null, A)).body.length, msgsBefore); // no terminal / agent chat lines

    // the other way round: a mail Stop does not mark the apply agent idle
    assert.equal(await runHook(mainPre), null);
    assert.equal((await state()).busy, true);
    await mailHook({ hook_event_name: 'Stop', last_assistant_message: 'done' });
    assert.equal((await state()).busy, true);

    const evs = await feed();
    assert.ok(has(evs, /^\[mail avash\] /, 'tool'));
    assert.ok(has(evs, /^\[mail avash\] Run ended: Q9: go\?/, 'mail'));
    assert.ok(!evs.some((e) => e.session === 'mail-s9'));
    assert.ok(!JSON.stringify(evs).includes('SECRET-MAIL-BODY'), 'tool output of a mail run is not stored');
  });

  await t.test('a mail run is not blocked by an active main runner (one-agent-at-a-time is for the apply lane)', async () => {
    const realRunning = runner.running;
    runner.running = () => true;
    try {
      const held = await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'do something' });
      assert.equal(held.decision, 'block');
      assert.equal((await runHook(mainPre)).hookSpecificOutput.permissionDecision, 'deny');
      assert.equal(await mailHook({ hook_event_name: 'UserPromptSubmit', prompt: 'Scheduled mail run' }), null);
      assert.equal(await mailHook(mailPre), null);
    } finally { runner.running = realRunning; }
    // the queued dashboard message is still there for the apply agent
    const post = await runHook({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Read', tool_input: {}, tool_response: 'ok' });
    assert.match(post.hookSpecificOutput.additionalContext, /skip #24/);
    assert.equal((await state()).pendingMessages, 0);
  });

  await t.test('STOP denies a mail PreToolUse (dashboard cli still passes); Resume lifts it', async () => {
    await control('stop');
    const denied = await mailHook(mailPre);
    assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(denied.hookSpecificOutput.permissionDecisionReason, /STOP/);
    assert.equal(await mailHook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'node dashboard/cli.js mail-note "stopped"' } }), null);
    assert.equal((await state()).mail.held, 'stop');
    const refused = await req('POST', '/api/mail', { action: 'run' }, A);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /STOP/);
    await control('resume');
    assert.equal(await mailHook(mailPre), null);
    assert.equal((await state()).mail.held, null);
    assert.equal(mailRuns.length, 0);
  });

  await t.test('mail-ask: increasing M<n>, own namespace beside Q<n>, flags not in the text', async () => {
    assert.equal(await ask('avash', 'Reply to Acme (Dana):\nHi Dana, thank you for the JD.'), 'M1');
    assert.equal(await ask('lewis', 'Reply to Beta: yes, Tuesday works.', ['Send', 'Edit', 'Discard']), 'M2');
    let st = await state();
    assert.deepEqual(st.openQuestions.map((q) => q.qid).sort(), ['M1', 'M2', 'Q1']); // Q1 is still open next to M1
    const m1 = st.openQuestions.find((q) => q.qid === 'M1'), m2 = st.openQuestions.find((q) => q.qid === 'M2');
    assert.equal(m1.text, 'M1 (Avash mail): Reply to Acme (Dana):\nHi Dana, thank you for the JD.');
    assert.deepEqual(m1.options, ['Send', 'Discard']);
    assert.match(m2.text, /^M2 \(Lewis mail\): /);
    assert.deepEqual(m2.options, ['Send', 'Edit', 'Discard']);
    // not a mail person / empty text -> refused, no number used up
    const bad = await req('POST', '/cli/mail-ask', { person: 'carlos', text: 'x' }, H);
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /unknown person/);
    assert.equal((await req('POST', '/cli/mail-ask', { person: 'avash', text: '  ' }, H)).status, 400);
    // cli.js: prints the M<n> only; --person / --options are not part of the text
    const c3 = await runCli(['mail-ask', '--person', 'lewis', '--options', 'Send / Edit / Discard', 'Reply to Gamma:', 'Hello']);
    assert.deepEqual([c3.code, c3.out], [0, 'M3']);
    const f = path.join(DATA, 'draft.txt');
    fs.writeFileSync(f, 'Reply to Delta:\nThanks, see you then.\n');
    const c4 = await runCli(['mail-ask', '--file', f], { BIDBOT_MAIL_PERSON: 'avash' }); // person from the mail run's env
    assert.deepEqual([c4.code, c4.out], [0, 'M4']);
    const cBad = await runCli(['mail-ask', '--person', 'carlos', 'x']);
    assert.deepEqual([cBad.code, cBad.out], [2, '']);
    assert.match(cBad.err, /unknown person/);
    st = await state();
    const m3 = st.openQuestions.find((q) => q.qid === 'M3'), m4 = st.openQuestions.find((q) => q.qid === 'M4');
    assert.equal(m3.text, 'M3 (Lewis mail): Reply to Gamma: Hello');
    assert.deepEqual(m3.options, ['Send', 'Edit', 'Discard']);
    assert.equal(m4.text, 'M4 (Avash mail): Reply to Delta:\nThanks, see you then.');
    assert.equal(st.mail.openCards, 4);
    assert.ok(st.openQuestions.some((q) => q.qid === 'Q1'));
    // a new Q1 from the apply agent replaces the old Q1 only
    await req('POST', '/cli/say', { text: 'Q1: remote ok? Reply "Q1 Yes" or "Q1 No".' }, H);
    st = await state();
    assert.equal(st.openQuestions.filter((q) => q.qid === 'Q1').length, 1);
    assert.equal(st.mail.openCards, 4);
    assert.equal(st.pendingMessages, 0);
  });

  await t.test('answering an M card: mail-answers queue + an "answers" run, never a pending message', async () => {
    const m1 = await card('M1');
    const r = await req('POST', `/api/questions/${m1.id}/answer`, { answer: 'Send' }, A);
    assert.deepEqual(r.body, { ok: true, mail: true });
    assert.deepEqual(slim(await answersOf('avash')), [['M1', 'avash', 'Send']]);
    let st = await state();
    assert.equal(st.pendingMessages, 0);
    assert.ok(!st.openQuestions.some((q) => q.qid === 'M1'));
    assert.equal(st.mail.pendingAnswers, 1);
    // the run for that person, with the mail settings and limits
    assert.equal(mailRuns.length, 1);
    const run = mailRuns[0];
    assert.match(run.prompt, /person "avash", mode "answers"/);
    assert.match(run.prompt, /\.claude\/skills\/mail-check\/SKILL\.md/);
    assert.deepEqual(run.args, ['--settings', path.resolve(SETTINGS)]);
    assert.equal(run.permissionMode, 'dontAsk');
    assert.equal(run.maxMs, 25 * 60e3);
    assert.deepEqual(run.env, { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: 'avash' });
    assert.equal(run.resume, undefined); // never the apply agent's session
    assert.deepEqual([st.mail.running.person, st.mail.running.mode], ['avash', 'answers']);
    const msg = (await req('GET', '/api/messages', null, A)).body.find((x) => x.text === 'M1 Send');
    assert.ok(msg && msg.delivered_ts, 'shown in the chat, but not waiting for the apply agent');

    // by chat message, while the first run works: queued for the other person, one run at a time
    assert.deepEqual((await req('POST', '/api/messages', { text: 'M2 Discard' }, A)).body, { ok: true, mail: true });
    assert.deepEqual((await req('POST', '/api/messages', { text: 'm3: Edit - shorter please' }, A)).body, { ok: true, mail: true });
    assert.deepEqual(slim(await answersOf('lewis')), [['M2', 'lewis', 'Discard'], ['M3', 'lewis', 'Edit - shorter please']]);
    assert.equal((await answersOf()).length, 3);
    st = await state();
    assert.equal(st.pendingMessages, 0);
    assert.deepEqual(st.openQuestions.map((q) => q.qid).sort(), ['M4', 'Q1']);
    assert.deepEqual(st.mail.queue, [{ person: 'lewis', mode: 'answers' }]);
    assert.equal(mailRuns.length, 1);
    await sleep(400); // past the apply agent's wake delay: still nothing for it
    assert.equal((await state()).pendingMessages, 0);

    // first run ends -> the next one starts; cost and result are kept per person
    fake.end(0, { result: { is_error: false, subtype: 'success', cost: 0.37 } });
    assert.equal(mailRuns.length, 2);
    assert.match(mailRuns[1].prompt, /person "lewis", mode "answers"/);
    assert.deepEqual(mailRuns[1].env, { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: 'lewis' });
    st = await state();
    const av = st.mail.persons.avash;
    assert.deepEqual([av.ok, av.code, av.cost, av.mode, av.stopped, av.timedOut], [true, 0, 0.37, 'answers', false, false]);
    assert.equal(st.mail.running.person, 'lewis');
    assert.ok(has(await feed(), /^\[mail avash\] Mail run finished \(answers, exit 0, 1 min, \$0\.37\)$/, 'mail'));

    // an M number the lane never handed out is an ordinary message for the apply agent
    assert.deepEqual((await req('POST', '/api/messages', { text: 'M99 hello' }, A)).body, { ok: true });
    assert.equal((await state()).pendingMessages, 1);
    const post = await runHook({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Read', tool_input: {}, tool_response: 'ok' });
    assert.match(post.hookSpecificOutput.additionalContext, /M99 hello/);
  });

  await t.test('mail-ack removes handled answers; a later answer replaces the earlier one', async () => {
    assert.deepEqual((await req('POST', '/cli/mail-ack', { mids: ['M1'] }, H)).body, { ok: true, n: 1 });
    assert.deepEqual(await answersOf('avash'), []);
    assert.deepEqual((await req('POST', '/cli/mail-ack', { mids: ['M1'] }, H)).body, { ok: true, n: 0 });
    // the user changes their mind on M3 before the run picked it up
    assert.deepEqual((await req('POST', '/api/messages', { text: 'M3 Send' }, A)).body, { ok: true, mail: true });
    const viaCli = await runCli(['mail-answers', '--person', 'lewis']);
    assert.equal(viaCli.code, 0);
    assert.deepEqual(slim(JSON.parse(viaCli.out).answers), [['M2', 'lewis', 'Discard'], ['M3', 'lewis', 'Send']]);
    assert.deepEqual(slim(JSON.parse((await runCli(['mail-answers'], { BIDBOT_MAIL_PERSON: 'avash' })).out).answers), []);
    const acked = await runCli(['mail-ack', 'M2', 'm3']);
    assert.deepEqual([acked.code, acked.out], [0, 'ok 2']);
    assert.equal((await runCli(['mail-ack'])).code, 2);
    assert.deepEqual(await answersOf(), []);
    // a message for an acknowledged card is not passed on to anyone
    assert.deepEqual((await req('POST', '/api/messages', { text: 'M2 send it after all' }, A)).body, { ok: true, mail: true });
    assert.deepEqual(await answersOf(), []);
    assert.equal((await state()).pendingMessages, 0);
    assert.ok(has(await feed(), /^M2 was already handled/, 'mail'));
    // the run queued for "M3 Send" finds nothing left to do and is dropped
    assert.deepEqual((await state()).mail.queue, [{ person: 'lewis', mode: 'answers' }]);
    fake.end(0);
    const st = await state();
    assert.equal(mailRuns.length, 2);
    assert.equal(st.mail.running, null);
    assert.deepEqual(st.mail.queue, []);
  });

  await t.test('dismissing an M card queues "Discard" and starts no run', async () => {
    const m4 = await card('M4');
    assert.deepEqual((await req('POST', `/api/questions/${m4.id}/dismiss`, null, A)).body, { ok: true });
    assert.deepEqual(slim(await answersOf('avash')), [['M4', 'avash', 'Discard']]);
    assert.equal(await ask('avash', 'Reply to Epsilon: hello'), 'M5');
    assert.equal(await ask('lewis', 'Reply to Zeta: hello'), 'M6');
    const all = await req('POST', '/api/questions/dismiss-all', null, A);
    assert.deepEqual(all.body, { ok: true, n: 3 }); // Q1, M5, M6
    assert.deepEqual(slim(await answersOf()).sort(), [['M4', 'avash', 'Discard'], ['M5', 'avash', 'Discard'], ['M6', 'lewis', 'Discard']]);
    const st = await state();
    assert.equal(st.openQuestions.length, 0);
    assert.equal(st.pendingMessages, 0);
    assert.equal(st.mail.running, null);
    assert.deepEqual(st.mail.queue, []);
    assert.equal(mailRuns.length, 2);
    assert.deepEqual((await req('POST', '/cli/mail-ack', { mids: ['M4', 'M5', 'M6'] }, H)).body, { ok: true, n: 3 });
    assert.equal((await state()).mail.pendingAnswers, 0);
  });

  await t.test('mail-note: chat line via "mail", last note per person, nothing for the apply agent', async () => {
    const r = await req('POST', '/cli/mail-note', { person: 'avash', text: 'Checked 12 mails: 2 drafts, 1 rejection.\nAcme: JD received.' }, H);
    assert.deepEqual(r.body, { ok: true, person: 'avash' });
    const c = await runCli(['mail-note', '--alert', '--person', 'lewis', 'Interview', 'request', 'from', 'Beta']);
    assert.deepEqual([c.code, c.out], [0, 'ok']);
    assert.equal((await req('POST', '/cli/mail-note', { person: 'avash', text: '' }, H)).status, 400);
    const msgs = (await req('GET', '/api/messages', null, A)).body.filter((m) => m.via === 'mail');
    assert.deepEqual(msgs.map((m) => [m.author, m.text]), [
      ['agent', '[mail avash] Checked 12 mails: 2 drafts, 1 rejection.\nAcme: JD received.'],
      ['agent', '[mail lewis] Interview request from Beta'],
    ]);
    const st = await state();
    assert.equal(st.mail.persons.avash.note, 'Checked 12 mails: 2 drafts, 1 rejection.');
    assert.equal(st.mail.persons.lewis.note, 'Interview request from Beta');
    assert.equal(st.pendingMessages, 0);
    assert.equal(st.openQuestions.length, 0);
  });

  await t.test('Check now; Pause holds new mail runs only; STOP kills the running one and drops the queue', async () => {
    assert.equal((await req('POST', '/api/mail', { action: 'run', person: 'carlos' }, A)).status, 409);
    assert.equal((await req('POST', '/api/mail', { action: 'nope' }, A)).status, 400);
    assert.equal((await req('POST', '/api/mail', { action: 'run' })).status, 401);

    await control('pause');
    let r = await req('POST', '/api/mail', { action: 'run', person: 'avash' }, A);
    assert.deepEqual([r.status, r.body.ok, r.body.queued, r.body.held], [200, true, 1, 'paused']);
    assert.deepEqual([r.body.mail.held, r.body.mail.queue, r.body.mail.running], ['pause', [{ person: 'avash', mode: 'check' }], null]);
    assert.equal(mailRuns.length, 2);
    await control('resume');
    assert.equal(mailRuns.length, 3);
    assert.match(mailRuns[2].prompt, /person "avash", mode "check"/);

    // Pause while a mail run works: it keeps going (not killed, its tool calls are not held)
    await control('pause');
    assert.equal(fake.kills, 0);
    assert.equal(await mailHook(mailPre), null);
    await control('resume');
    assert.ok(fake.running());

    // "Check now" for both: the running check is not queued twice
    r = await req('POST', '/api/mail', { action: 'run' }, A);
    assert.deepEqual([r.body.queued, r.body.held, r.body.mail.queue], [1, null, [{ person: 'lewis', mode: 'check' }]]);

    await control('stop');
    assert.equal(fake.kills, 1);
    let st = await state();
    assert.deepEqual(st.mail.queue, []);
    assert.equal(st.mail.held, 'stop');
    assert.equal((await mailHook(mailPre)).hookSpecificOutput.permissionDecision, 'deny');
    fake.end(1); // the killed process exits
    st = await state();
    const av = st.mail.persons.avash;
    assert.deepEqual([av.ok, av.stopped, av.code, av.mode], [false, true, 1, 'check']);
    assert.equal(st.mail.running, null);
    assert.equal(mailRuns.length, 3);
    assert.equal((await req('POST', '/api/mail', { action: 'run' }, A)).status, 409);
    const evs = await feed();
    assert.ok(has(evs, /^Mail lane stopped: running mail run killed, 1 queued run\(s\) dropped$/, 'mail'));
    assert.ok(has(evs, /^\[mail avash\] Mail run stopped \(check, exit 1, 1 min\)$/, 'mail'));
    // Resume: the dropped runs do not come back by themselves
    await control('resume');
    st = await state();
    assert.deepEqual([st.mail.held, st.mail.running, st.mail.queue, mailRuns.length], [null, null, [], 3]);
    assert.equal(await mailHook(mailPre), null);
  });

  await t.test('schedule: on -> a due slot queues every person once; off, weekend, Pause -> nothing', async () => {
    const on = await req('POST', '/api/mail', { action: 'enable' }, A);
    assert.deepEqual([on.status, on.body.ok, on.body.mail.enabled], [200, true, true]);
    const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'));
    assert.equal(saved.mail.enabled, true);
    assert.equal(saved.mail.settingsFile, SETTINGS);
    assert.equal(mailRuns.length, 3); // switching on never runs a slot that is already under way

    mail.tick(utc(2027, 3, 1, 14, 5)); // Monday 09:05 EST
    let st = await state();
    assert.equal(st.mail.lastSlot, '2027-03-01 09:00');
    assert.equal(mailRuns.length, 4);
    assert.match(mailRuns[3].prompt, /person "avash", mode "check"/);
    assert.deepEqual(st.mail.queue, [{ person: 'lewis', mode: 'check' }]);
    assert.ok(has(await feed(), /^Mail check due \(2027-03-01 09:00, America\/New_York\): avash, lewis$/, 'mail'));
    mail.tick(utc(2027, 3, 1, 14, 5)); mail.tick(utc(2027, 3, 1, 14, 6)); // the 30 s timer again: same slot, nothing new
    assert.deepEqual((await state()).mail.queue, [{ person: 'lewis', mode: 'check' }]);
    assert.equal(mailRuns.length, 4);
    fake.end(0, { result: { is_error: false, subtype: 'success', cost: 0.5 } });
    assert.equal(mailRuns.length, 5);
    assert.match(mailRuns[4].prompt, /person "lewis", mode "check"/);
    fake.end(0);
    mail.tick(utc(2027, 3, 1, 16, 30)); // 11:30 EST: between slots
    assert.equal(mailRuns.length, 5);

    // Pause: the slot is not used up, it runs after Resume (inside the catch-up window)
    await control('pause');
    mail.tick(utc(2027, 3, 1, 18, 5)); // 13:05 EST
    st = await state();
    assert.deepEqual([st.mail.lastSlot, st.mail.queue, mailRuns.length], ['2027-03-01 09:00', [], 5]);
    await control('resume');
    mail.tick(utc(2027, 3, 1, 18, 6));
    assert.equal((await state()).mail.lastSlot, '2027-03-01 13:00');
    assert.equal(mailRuns.length, 6);
    fake.end(0); fake.end(0); // avash, then lewis
    assert.equal(mailRuns.length, 7);

    mail.tick(utc(2027, 3, 6, 14, 5)); // Saturday 09:05 EST
    assert.equal(mailRuns.length, 7);
    assert.equal((await state()).mail.lastSlot, '2027-03-01 13:00');

    const off = await req('POST', '/api/mail', { action: 'disable' }, A);
    assert.equal(off.body.mail.enabled, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8')).mail.enabled, false);
    mail.tick(utc(2027, 3, 8, 14, 5)); // Monday 09:05 EST, schedule off
    st = await state();
    assert.deepEqual([st.mail.lastSlot, st.mail.queue, st.mail.running, mailRuns.length], ['2027-03-01 13:00', [], null, 7]);
  });

  await t.test('failed run and missing settings file: person state shows it, nothing else starts wrongly', async () => {
    let r = await req('POST', '/api/mail', { action: 'run', person: 'lewis' }, A);
    assert.equal(r.body.mail.running.person, 'lewis');
    fake.end(1, { timedOut: true, error: 'boom' });
    let st = await state();
    const lw = st.mail.persons.lewis;
    assert.deepEqual([lw.ok, lw.timedOut, lw.stopped, lw.code, lw.error], [false, true, false, 1, 'boom']);
    assert.ok(has(await feed(), /^\[mail lewis\] Mail run timed out \(check, exit 1, 1 min\): boom$/, 'mail'));
    assert.equal(lw.note, 'Interview request from Beta'); // the last note stays

    // without its settings file a mail run would get the apply session's permissions: it must not start
    fs.renameSync(SETTINGS, SETTINGS + '.off');
    try {
      const n = mailRuns.length;
      r = await req('POST', '/api/mail', { action: 'run', person: 'avash' }, A);
      assert.equal(r.status, 200);
      assert.equal(mailRuns.length, n);
      st = await state();
      assert.equal(st.mail.running, null);
      assert.deepEqual(st.mail.queue, []);
      assert.equal(st.mail.persons.avash.ok, false);
      assert.match(st.mail.persons.avash.error, /mail settings file not found/);
      assert.ok(has(await feed(), /^\[mail avash\] Mail run not started: mail settings file not found/, 'mail'));
    } finally { fs.renameSync(SETTINGS + '.off', SETTINGS); }
    r = await req('POST', '/api/mail', { action: 'run', person: 'avash' }, A);
    assert.equal(r.body.mail.running.person, 'avash');
    fake.end(0);
    assert.equal((await state()).mail.persons.avash.ok, true);
  });

  await t.test('the mail people are the enabled rows of profiles/index.md: a new person needs no code change', async () => {
    const run = (person) => req('POST', '/api/mail', person ? { action: 'run', person } : { action: 'run' }, A);
    const lane = async () => { mail.refreshPeople(); return (await state()).mail; };

    // Dana's Chrome profile is enabled in index.md, but she has no profile file yet
    PEOPLE.index({ chrome: [...MH.CHROME, MH.DANA] });
    let m = await lane();
    assert.deepEqual([m.people, m.notReady, m.peopleError], [['avash', 'lewis'], [{ person: 'dana', why: 'the profile file is missing' }], null]);
    let r = await run('dana');
    assert.equal(r.status, 409);
    assert.match(r.body.error, /not a mail person: dana \(the profile file is missing\)/);
    r = await req('POST', '/cli/mail-ask', { person: 'dana', text: 'x' }, H);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /unknown person "dana" \(mail people: avash, lewis\)/);

    // with a "## Mail replies" section and a mailbox of her own she is a mail person like the others
    PEOPLE.profile('dana-quill', { Mailbox: 'third.person@outlook.com' });
    m = await lane();
    assert.deepEqual([m.people, m.notReady], [['avash', 'dana', 'lewis'], []]);
    const n = mailRuns.length;
    r = await run('dana-quill-de'); // a bot profile id of her row names her too
    assert.equal(r.status, 200);
    assert.equal(r.body.mail.running.person, 'dana');
    assert.match(mailRuns[n].prompt, /person "dana", mode "check"/);
    assert.deepEqual(mailRuns[n].env, { BIDBOT_MAIL_RUN: '1', BIDBOT_MAIL_PERSON: 'dana' });
    const mid = await ask('dana-quill', 'Reply to Epsilon: yes, Thursday works.');
    assert.match(String(mid), /^M\d+$/);
    assert.equal((await card(mid)).text, `${mid} (Dana mail): Reply to Epsilon: yes, Thursday works.`);
    fake.end(0);
    assert.equal((await lane()).persons.dana.ok, true);

    // "Check now" for everybody, then her row is switched off again: her queued run is dropped, the others run
    r = await run();
    assert.deepEqual([r.body.mail.running.person, r.body.mail.queue], ['avash', [{ person: 'dana', mode: 'check' }, { person: 'lewis', mode: 'check' }]]);
    PEOPLE.index();
    mail.refreshPeople();
    fake.end(0);
    m = await lane();
    assert.deepEqual([m.people, m.notReady, m.running.person, m.queue], [['avash', 'lewis'], [], 'lewis', []]);
    assert.ok(has(await feed(), /^\[mail dana\] Queued mail run dropped: not an enabled person in profiles\/index\.md$/, 'mail'));
    fake.end(0);
    assert.equal(mailRuns.length, n + 3);
    // her card is still there; answering it starts no run for somebody who is not enabled
    const c = await card(mid);
    assert.deepEqual((await req('POST', `/api/questions/${c.id}/answer`, { answer: 'Send' }, A)).body, { ok: true, mail: true });
    assert.equal(mailRuns.length, n + 3);
    assert.equal((await run('dana')).status, 409);

    // no index.md = nobody is enabled: nothing runs, and the state says why
    fs.rmSync(path.join(PEOPLE.profiles, 'index.md'));
    m = await lane();
    assert.deepEqual([m.people, m.notReady], [[], []]);
    assert.match(m.peopleError, /index\.md is missing/);
    r = await run();
    assert.equal(r.status, 409);
    assert.match(r.body.error, /^nobody is set up for mail: .*index\.md is missing/);
    assert.equal((await run('avash')).status, 409);
    assert.equal(mailRuns.length, n + 3);
    PEOPLE.index();
    m = await lane();
    assert.deepEqual([m.people, m.notReady, m.peopleError, m.running, m.queue], [['avash', 'lewis'], [], null, null, []]);
  });

  await t.test('the apply lane is as it was', async () => {
    const st = await state();
    assert.equal(st.session, 's1');
    assert.equal(db.get('transcript'), MAIN_T);
    assert.equal(st.status, 'Avash - Dice - #24 Acme');
    assert.equal(st.pendingMessages, 0);
    assert.equal(st.runner.running, false);
    assert.equal(fake.kills, 1);
  });
});
