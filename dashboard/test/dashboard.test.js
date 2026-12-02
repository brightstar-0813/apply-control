'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'bbdash-'));
const PORT = 18000 + Math.floor(Math.random() * 1000);
process.env.BIDBOT_DASH_DATA = DATA;
fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ port: PORT, runner: { enabled: false }, slack: { enabled: false } }));

const { parseQuestion } = require('../lib/questions');
const { redact, summarize } = require('../lib/redact');

test('parseQuestion takes the last Q and its quoted options', () => {
  const q = parseQuestion('blah Q1: old\n\nQ3: Shall I go? Reply "Q3 go", or "Q3 go cloudflare" to change.');
  assert.equal(q.qid, 'Q3');
  assert.deepEqual(q.options, ['go', 'go cloudflare']);
  const q2 = parseQuestion('Q4 (Avash #24): hybrid? Options: Yes / No. Reply "Q4 Yes".');
  assert.equal(q2.qid, 'Q4');
  assert.deepEqual(q2.options, ['Yes', 'No']);
  assert.equal(parseQuestion('no question here'), null);
});

test('redact masks secrets', () => {
  const r = redact({ password: 'x', command: 'curl https://hooks.slack.com/services/T/B/C', elements: [{ uid: 'password-field', value: 'hunter2' }] });
  assert.equal(r.password, '[redacted]');
  assert.ok(!r.command.includes('hooks.slack.com/services'));
  assert.equal(r.elements[0].value, '[redacted]');
  assert.match(summarize('mcp__chrome-devtools__navigate_page', { url: 'https://x.y' }), /Navigate https:\/\/x\.y/);
});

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

function runHook(payload) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'hook.js')], { env: { ...process.env, BIDBOT_DASH_DATA: DATA } });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('exit', () => resolve(out ? JSON.parse(out) : null));
    c.stdin.end(JSON.stringify(payload));
  });
}

test('server: setup, login, hooks, pause, gates, messages', async (t) => {
  const { server } = require('../server');
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  t.after(() => server.close());
  const cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'));

  // no auth -> 401; remote setup refused
  assert.equal((await req('GET', '/api/state')).status, 401);
  assert.equal((await req('POST', '/api/setup', { token: cfg.setupToken, password: 'longenough1' }, { 'X-Forwarded-For': '1.2.3.4' })).status, 403);
  const setup = await req('POST', '/api/setup', { token: cfg.setupToken, password: 'longenough1' });
  assert.equal(setup.status, 200);
  const cookie = setup.headers['set-cookie'][0].split(';')[0];
  const A = { Cookie: cookie };
  assert.equal((await req('POST', '/api/login', { password: 'wrong' })).status, 401);
  assert.equal((await req('POST', '/api/login', { password: 'longenough1' })).status, 200);
  assert.equal((await req('GET', '/api/state', null, A)).status, 200);
  // CSRF header required for writes
  assert.equal((await req('POST', '/api/control', { action: 'pause' }, { ...A, 'X-BB': '' })).status, 403);

  // hook without token -> 401; normal tool -> no output
  assert.equal((await req('POST', '/hook/event', {})).status, 401);
  const pre = { hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Read', tool_input: { file_path: 'C:/x' } };
  assert.equal(await runHook(pre), null);

  // message queued -> injected after next tool call
  await req('POST', '/api/messages', { text: 'skip #24' }, A);
  const post = await runHook({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Read', tool_input: {}, tool_response: 'ok' });
  assert.match(post.hookSpecificOutput.additionalContext, /skip #24/);

  // Stop with Q -> question card; Stop while message pending -> block
  await runHook({ hook_event_name: 'Stop', session_id: 's1', last_assistant_message: 'Done.\nQ7: continue? Reply "Q7 yes" or "Q7 no".' });
  let st = (await req('GET', '/api/state', null, A)).body;
  assert.equal(st.openQuestions[0].qid, 'Q7');
  assert.deepEqual(st.openQuestions[0].options, ['yes', 'no']);
  await req('POST', `/api/questions/${st.openQuestions[0].id}/answer`, { answer: 'yes' }, A);
  const stop2 = await runHook({ hook_event_name: 'Stop', session_id: 's1', last_assistant_message: 'x' });
  assert.equal(stop2.decision, 'block');
  assert.match(stop2.reason, /Q7 yes/);

  // gate: git push waits for approval -> approve -> allow
  const hookP = runHook({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Bash', tool_input: { command: 'git push origin main' } });
  let appr;
  for (let i = 0; i < 30 && !appr; i++) { await new Promise((r) => setTimeout(r, 200)); appr = (await req('GET', '/api/state', null, A)).body.pendingApprovals[0]; }
  assert.ok(appr, 'approval created');
  await req('POST', '/api/approvals/' + appr.id, { decision: 'approve' }, A);
  const gated = await hookP;
  assert.equal(gated.hookSpecificOutput.permissionDecision, 'allow');

  // stop -> deny; dashboard cli always passes
  await req('POST', '/api/control', { action: 'stop' }, A);
  const denied = await runHook(pre);
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(await runHook({ ...pre, tool_name: 'Bash', tool_input: { command: 'node dashboard/cli.js wait' } }), null);
  await req('POST', '/api/control', { action: 'resume' }, A);
  assert.equal(await runHook(pre), null);

  // cli wait gets a message sent while waiting
  const waitP = req('GET', '/cli/wait?timeout=10', null, { 'X-Hook-Token': cfg.hookToken });
  await new Promise((r) => setTimeout(r, 200));
  await req('POST', '/api/messages', { text: 'cap 10' }, A);
  const w = await waitP;
  assert.equal(w.body.messages[0].text, 'cap 10');

  // delete / unsend a queued message, clear chat, dismiss all questions
  await req('POST', '/api/messages', { text: 'oops wrong' }, A);
  let msgs = (await req('GET', '/api/messages', null, A)).body;
  const oops = msgs.find((x) => x.text === 'oops wrong');
  assert.equal((await req('POST', '/api/messages/' + oops.id + '/delete', null, A)).status, 200);
  assert.equal((await req('GET', '/api/state', null, A)).body.pendingMessages, 0);
  await runHook({ hook_event_name: 'Stop', session_id: 's1', last_assistant_message: 'Q8: go? Reply "Q8 yes".' });
  assert.equal((await req('POST', '/api/questions/dismiss-all', null, A)).status, 200);
  assert.equal((await req('GET', '/api/state', null, A)).body.openQuestions.length, 0);
  assert.equal((await req('POST', '/api/messages/clear', null, A)).status, 200);
  assert.equal((await req('GET', '/api/messages', null, A)).body.length, 0);

  // one agent at a time: fake an active headless run
  const { runner } = require('../server');
  const realRunning = runner.running, realKill = runner.kill;
  let killed = false;
  runner.running = () => !killed; runner.kill = () => { killed = true; return true; };
  const held = await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'do something' });
  assert.equal(held.decision, 'block');
  assert.match(held.reason, /take over/);
  const denied2 = await runHook(pre);
  assert.equal(denied2.hookSpecificOutput.permissionDecision, 'deny');
  const headlessOk = await new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'hook.js')], { env: { ...process.env, BIDBOT_DASH_DATA: DATA, BIDBOT_DASH_RUNNER: '1' } });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('exit', () => resolve(out)); c.stdin.end(JSON.stringify(pre));
  });
  assert.equal(headlessOk, '');
  const took = await runHook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'take over' });
  assert.ok(killed, JSON.stringify(took));
  assert.match(took.hookSpecificOutput.additionalContext, /took over/);
  assert.equal(await runHook(pre), null);
  runner.running = realRunning; runner.kill = realKill;
});

test('bots: sync, commands, results, person allowlist, LinkedIn refused', () => {
  const { createBots } = require('../lib/bots');
  const events = [];
  const bots = createBots({ onEvent: (e) => events.push(e) });
  bots.sync({ botId: 'abc123-window', state: { person: 'avash-chapagain', personLabel: 'Avash', persons: [{ id: 'avash-chapagain' }, { id: 'carlos-x' }] } });
  const b = bots.list()[0];
  assert.deepEqual(b.state.persons.map((p) => p.id), ['avash-chapagain']);
  assert.throws(() => bots.enqueue(b.botId, 'filter', { value: 'linkedin' }), /LinkedIn/);
  assert.throws(() => bots.enqueue(b.botId, 'person', { value: 'carlos-x' }), /Avash or Lewis/);
  assert.throws(() => bots.enqueue(b.botId, 'evil'), /unknown/);
  const c = bots.enqueue(b.botId, 'loadSheet');
  const out = bots.sync({ botId: b.botId });
  assert.equal(out.commands[0].cmd, 'loadSheet');
  bots.sync({ botId: b.botId, results: [{ id: c.id, ok: true, message: 'Loaded 22 jobs' }] });
  assert.equal(bots.list()[0].commands[0].status, 'done');
  assert.ok(events.some((e) => /Loaded 22 jobs/.test(e.summary)));
});

test('bots: resume builds counted per day, queue reloads only re-base', () => {
  const { createBots } = require('../lib/bots');
  const kv = new Map(); const store = { get: (k, d) => (kv.has(k) ? JSON.parse(kv.get(k)) : d), set: (k, v) => kv.set(k, JSON.stringify(v)) };
  let t = new Date(2026, 10, 22, 9, 0).getTime();
  const bots = createBots({ onEvent: () => {}, store, clock: () => t });
  const sync = (queue, built) => bots.sync({ botId: 'abc123-window', state: { person: 'avash-chapagain', counters: { queue, built } } });
  sync(10, 2); assert.deepEqual([bots.list()[0].built.today, bots.list()[0].built.lastBuiltAt], [0, null]); // first sight: baseline only
  t += 60e3; sync(10, 3); assert.equal(bots.list()[0].built.today, 1); assert.equal(bots.list()[0].built.lastBuiltAt, t);
  t += 60e3; sync(25, 9); assert.equal(bots.list()[0].built.today, 1); // Load from sheet: no fake builds
  t += 60e3; sync(25, 11); assert.equal(bots.list()[0].built.today, 3);
  const again = createBots({ onEvent: () => {}, store, clock: () => t }); // server restart keeps today's count
  again.sync({ botId: 'abc123-window', state: { counters: { queue: 25, built: 11 } } }); assert.equal(again.list()[0].built.today, 3);
  t = new Date(2026, 10, 23, 8, 0).getTime(); sync(25, 11); assert.equal(bots.list()[0].built.today, 0); // new day
});

test('bots: today = built / submitted / skipped / errors per site, first sight is only a baseline', () => {
  const { createBots, siteOf } = require('../lib/bots');
  assert.deepEqual(['www.dice.com', 'job-boards.greenhouse.io', 'acme.wd5.myworkdayjobs.com', 'careers.acme.com', ''].map(siteOf),
    ['Dice', 'Greenhouse', 'Workday', 'Other sites', 'Other sites']);
  const kv = new Map(); const store = { get: (k, d) => (kv.has(k) ? JSON.parse(kv.get(k)) : d), set: (k, v) => kv.set(k, JSON.stringify(v)) };
  let t = new Date(2026, 11, 2, 9, 0).getTime();
  const bots = createBots({ onEvent: () => {}, store, clock: () => t });
  const row = (n, host, status, built, error) => ({ key: n, row: n, company: 'Co' + n, title: 'Dev', source: host, status, built, error, link: `https://${host}/job/${n}` });
  const sync = (rows, person = 'avash-chapagain') => bots.sync({ botId: 'abc123-window', state: { person, personLabel: person, rows, rowsTotal: rows.length } });
  const day = () => bots.today()[0];
  const site = (name) => day().sites.find((s) => s.site === name);

  sync([row(1, 'dice.com', 'pending', false), row(2, 'dice.com', 'applied', true), row(3, 'boards.greenhouse.io', 'done', true),
    row(4, 'careers.acme.com', 'error', false, 'old'), row(5, 'dice.com', 'pending', false), row(6, 'dice.com', 'pending', false)]);
  assert.deepEqual(day().totals, { built: 0, submitted: 0, skipped: 0, errors: 0, todo: 4, ready: 1 }); // work done before: not counted
  assert.equal(day().since, t); assert.equal(day().jobs.length, 0);
  assert.deepEqual(site('Dice'), { site: 'Dice', built: 0, submitted: 0, skipped: 0, errors: 0, todo: 3 });

  t += 60e3; // #1 built and applied, #3 applied from its saved files, #5 skipped, #6 fails
  sync([row(1, 'dice.com', 'applied', true), row(2, 'dice.com', 'applied', true), row(3, 'boards.greenhouse.io', 'applied', true),
    row(4, 'careers.acme.com', 'error', false, 'old'), row(5, 'dice.com', 'skipped', false), row(6, 'dice.com', 'error', false, 'upload failed')]);
  assert.deepEqual(day().totals, { built: 1, submitted: 2, skipped: 1, errors: 1, todo: 0, ready: 0 });
  assert.deepEqual(site('Dice'), { site: 'Dice', built: 1, submitted: 1, skipped: 1, errors: 1, todo: 0 });
  assert.deepEqual(site('Greenhouse'), { site: 'Greenhouse', built: 0, submitted: 1, skipped: 0, errors: 0, todo: 0 });
  assert.equal(site('Other sites'), undefined); // yesterday's error is not today's work
  assert.equal(day().jobs.find((j) => j.row === 6).error, 'upload failed');
  assert.equal(day().lastActivity, t);

  t += 60e3; // #6 retried: built, then applied → one submission, no error left
  sync([row(1, 'dice.com', 'applied', true), row(2, 'dice.com', 'applied', true), row(3, 'boards.greenhouse.io', 'applied', true),
    row(4, 'careers.acme.com', 'error', false, 'old'), row(5, 'dice.com', 'skipped', false), row(6, 'dice.com', 'running', true)]);
  assert.deepEqual(day().totals, { built: 2, submitted: 2, skipped: 1, errors: 0, todo: 1, ready: 1 });
  t += 60e3;
  const end = [row(1, 'dice.com', 'applied', true), row(2, 'dice.com', 'applied', true), row(3, 'boards.greenhouse.io', 'applied', true),
    row(4, 'careers.acme.com', 'error', false, 'old'), row(5, 'dice.com', 'skipped', false), row(6, 'dice.com', 'applied', true)];
  sync(end);
  assert.deepEqual(day().totals, { built: 2, submitted: 3, skipped: 1, errors: 0, todo: 0, ready: 0 });
  assert.deepEqual(day().jobs.map((j) => j.row), [6, 1, 3, 5]); // latest first, one line per job

  t += 60e3; // Load from sheet adds rows: new rows are a baseline, even when they arrive already applied
  sync([...end, row(7, 'dice.com', 'pending', false), row(8, 'dice.com', 'applied', true)]);
  assert.deepEqual(day().totals, { built: 2, submitted: 3, skipped: 1, errors: 0, todo: 1, ready: 0 });

  const again = createBots({ onEvent: () => {}, store, clock: () => t }); // server restart: today's work stays, also with the bot window closed
  assert.deepEqual(again.today()[0].totals, { built: 2, submitted: 3, skipped: 1, errors: 0, todo: 0, ready: 0 });
  assert.equal(again.today()[0].online, false); assert.equal(again.list().length, 0);
  again.sync({ botId: 'abc123-window', state: { person: 'avash-chapagain', rows: [...end, row(7, 'dice.com', 'skipped', false), row(8, 'dice.com', 'applied', true)], rowsTotal: 8 } });
  assert.equal(again.today()[0].totals.skipped, 2); // changed while the server was down: booked when seen

  t = new Date(2026, 11, 3, 8, 0).getTime(); // next day starts empty
  sync([...end, row(7, 'dice.com', 'pending', false), row(8, 'dice.com', 'applied', true)]);
  assert.deepEqual(day().totals, { built: 0, submitted: 0, skipped: 0, errors: 0, todo: 1, ready: 0 });
  assert.equal(day().since, null); assert.equal(day().date, '2026-12-03');

  // Mark skipped by hand: the bot keeps status done / pending with "Skipped — <reason>" in error
  t += 60e3;
  sync([...end, row(7, 'dice.com', 'pending', false, 'Skipped — On hold - CAPTCHA'), row(8, 'dice.com', 'done', true, 'Skipped — already applied 9/1/2026')]);
  assert.deepEqual(day().totals, { built: 0, submitted: 0, skipped: 2, errors: 0, todo: 0, ready: 0 }); // both skipped today; neither is still to do
});

test('bots: today with an older bridge (no built flag), then the flag arrives', () => {
  const { createBots } = require('../lib/bots');
  let t = new Date(2026, 11, 2, 9, 0).getTime();
  const bots = createBots({ onEvent: () => {}, clock: () => t });
  const row = (n, status, built) => ({ key: n, row: n, company: 'Co' + n, title: 'Dev', source: 'dice.com', status, link: `https://dice.com/job/${n}`, ...(built == null ? {} : { built }) });
  const sync = (rows) => bots.sync({ botId: 'abc123-window', state: { person: 'dmario-lewis', personLabel: 'Lewis', rows, rowsTotal: rows.length } });
  sync([row(1, 'pending'), row(2, 'done'), row(3, 'pending')]);
  t += 60e3; sync([row(1, 'running'), row(2, 'applied'), row(3, 'pending')]);
  assert.deepEqual(bots.today()[0].totals, { built: 0, submitted: 1, skipped: 0, errors: 0, todo: 2, ready: 0 }); // #2 was built before
  t += 60e3; sync([row(1, 'done'), row(2, 'applied'), row(3, 'pending')]);
  assert.equal(bots.today()[0].totals.built, 1);
  t += 60e3; sync([row(1, 'done', true), row(2, 'applied', true), row(3, 'pending', true)]); // bot reloaded: #3 has old files, not built today
  assert.equal(bots.today()[0].totals.built, 1);
  t += 60e3; sync([row(1, 'done', true), row(2, 'applied', true), row(3, 'pending', true), row(4, 'pending', false)]);
  t += 60e3; sync([row(1, 'done', true), row(2, 'applied', true), row(3, 'pending', true), row(4, 'running', true)]);
  assert.deepEqual(bots.today()[0].totals, { built: 2, submitted: 1, skipped: 0, errors: 0, todo: 3, ready: 3 });
});

test('live page: today per profile and site, active profile first', () => {
  const { createBots } = require('../lib/bots');
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const a = src.indexOf("// ---------------- overview: today's work"); const b = src.indexOf("$('thread').addEventListener");
  assert.ok(a > 0 && b > a);
  const mk = () => { // just enough of an element for the overview block
    const e = { children: [], className: '', attrs: {}, addEventListener() {}, setAttribute(k, v) { e.attrs[k] = v; } }; let html = '';
    Object.defineProperty(e, 'innerHTML', { get: () => html, set(v) { html = String(v); e.children = (html.match(/<section class="prof">/g) || []).map(() => Object.assign(mk(), { children: [mk(), mk(), mk()] })); } });
    return e;
  };
  const els = { tiles: mk(), breakdown: mk() };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const render = new Function('$', 'esc', 'hhmm', `let state = null, botsData = []; ${src.slice(a, b)}; return (today, st) => { todayData = today; state = st; renderOverview(); };`)((id) => els[id], esc, () => '10:00');
  const st = (o = {}) => ({ openQuestions: [], pendingApprovals: [], status: '', busy: false, lastEventTs: 0, ...o });

  render([], st());
  assert.match(els.tiles.innerHTML, /Open the bot window/); assert.equal(els.breakdown.children.length, 0);

  let t = new Date(2026, 11, 2, 9, 0).getTime();
  const bots = createBots({ onEvent: () => {}, clock: () => t });
  const row = (n, host, status, built) => ({ key: n, row: n, company: n === 1 ? '<Acme>' : 'Co' + n, title: 'Dev', source: host, status, built, link: `https://${host}/job/${n}` });
  const sync = (id, person, label, rows, batch) => bots.sync({ botId: id, state: { person, personLabel: label, rows, rowsTotal: rows.length, batch, batchMode: 'apply', filter: 'dice', status: 'Ready.' } });
  sync('aaaaaa-window', 'person-one', 'Anna One (SF)', [row(1, 'dice.com', 'pending', false), row(2, 'boards.greenhouse.io', 'pending', false)], { running: false });
  sync('bbbbbb-window', 'person-two', 'Bela Two (SF)', [row(1, 'dice.com', 'pending', false)], { running: false });
  t += 60e3;
  sync('aaaaaa-window', 'person-one', 'Anna One (SF)', [row(1, 'dice.com', 'applied', true), row(2, 'boards.greenhouse.io', 'skipped', false)], { running: false });
  sync('bbbbbb-window', 'person-two', 'Bela Two (SF)', [row(1, 'dice.com', 'pending', false)], { running: true });

  render(bots.today(), st());
  const secs = () => els.breakdown.children.map((s) => [s.attrs['aria-label'], s.className]);
  assert.deepEqual(secs(), [['Bela Two (SF)', 'prof active'], ['Anna One (SF)', 'prof']]); // running batch first
  assert.match(els.breakdown.children[0].children[0].innerHTML, /Active<\/span>.*Batch running · Generate \+ Apply · Filter: dice/);
  assert.match(els.tiles.innerHTML, /All profiles: <b class="">1<\/b> built · <b class="ok">1<\/b> submitted · <b class="">1<\/b> skipped · <b class="">0<\/b> errors · <b class="">1<\/b> to do/);
  const anna = els.breakdown.children[1].children;
  assert.match(anna[1].innerHTML, /<th scope="row">Dice<\/th><td class="n info">1<\/td><td class="n ok">1<\/td><td class="n zero">0<\/td>/);
  assert.match(anna[1].innerHTML, /<th scope="row">Greenhouse<\/th><td class="n zero">0<\/td><td class="n zero">0<\/td><td class="n">1<\/td>/);
  assert.match(anna[1].innerHTML, /<tfoot><tr><th scope="row">Total<\/th><td class="n info">1<\/td><td class="n ok">1<\/td><td class="n">1<\/td>/);
  assert.match(anna[1].innerHTML, /Counting started at 10:00 today/);
  assert.match(anna[2].innerHTML, /^<details class="jobs" data-bot="aaaaaa-window"><summary>Today's jobs \(2\)/); // closed: not the top profile
  assert.match(anna[2].innerHTML, /&#60;Acme&#62;.*Dice · built today.*Submitted/); assert.doesNotMatch(anna[2].innerHTML, /<Acme>/);

  sync('bbbbbb-window', 'person-two', 'Bela Two (SF)', [row(1, 'dice.com', 'pending', false)], { running: false });
  render(bots.today(), st());
  assert.deepEqual(secs(), [['Anna One (SF)', 'prof'], ['Bela Two (SF)', 'prof']]); // nobody active: latest work first
  assert.match(els.breakdown.children[0].children[2].innerHTML, /^<details class="jobs" data-bot="aaaaaa-window" open>/);
  render(bots.today(), st({ status: 'Bela · Dice · #1 applying', busy: true, lastEventTs: Date.now() }));
  assert.deepEqual(secs(), [['Bela Two (SF)', 'prof active'], ['Anna One (SF)', 'prof']]); // the agent's status line names it
});

test('tokens: job key from status, dedupe by message id, per-job sums', () => {
  const { jobKeyOf, createBook } = require('../lib/tokens');
  assert.equal(jobKeyOf('Avash · All · #24 Acme (Greenhouse) - filling').key, 'Avash #24');
  assert.equal(jobKeyOf('Avash · All · #24 Acme (Greenhouse) - filling').label, 'Acme (Greenhouse)');
  assert.equal(jobKeyOf('Avash · All · preflight').key, 'Avash overhead');
  let saved = null;
  const book = createBook(() => ({ jobs: {}, lastTs: 1 }), (v) => { saved = v; });
  const line = (id, ts) => ({ type: 'assistant', timestamp: new Date(ts).toISOString(), message: { id, usage: { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 5 } } });
  const status = (ts) => (ts < 2000 ? 'Avash #24 Acme - x' : 'Avash #25 Beta - y');
  assert.ok(book.line(line('a', 1500), status));
  assert.ok(!book.line(line('a', 1500), status)); // same API call split over lines
  assert.ok(book.line(line('b', 2500), status, true));
  book.flush();
  const l = book.list();
  assert.equal(l.length, 2);
  const j25 = l.find((j) => j.key === 'Avash #25');
  assert.equal(j25.total, 116); assert.equal(j25.subCalls, 1);
  assert.ok(saved.jobs['Avash #24']);
});

test('hook: dashboard messages are not delivered into subagent tool calls', async () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(src, /isSubagentCall\(p\) \? null : pendingContext\(\)/);
  const m = src.match(/function isSubagentCall\(p\) \{\r?\n\s*return (.*);\r?\n\}/); // checkout may be CRLF (autocrlf)
  const isSub = new Function('p', 'return ' + m[1]);
  assert.equal(isSub({ agent_id: 'a1' }), true);
  assert.equal(isSub({ transcript_path: String.raw`C:\p\sess\subagents\agent-a.jsonl` }), true);
  assert.equal(isSub({ transcript_path: String.raw`C:\p\sess.jsonl` }), false);
});
