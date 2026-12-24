'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setup, jobFolder, MAILBOX, CHROME, DANA } = require('./helpers');
const L = require('../lib');
const G = require('../guard');

const MCP = 'mcp__chrome-devtools__';
const ID = 'avash-chapagain';
const ENV = { BIDBOT_MAIL_PERSON: 'avash' };
const OUTREACH = path.join(os.tmpdir(), 'bidbot-cv', 'Person.pdf');
const ws = (...x) => path.join(L.ROOT, ...x);
const cdp = (name) => ws('scripts', 'cdp', name);
const whoamiText = (mailbox) => 'Script ran on page and returned:\n```json\n' + JSON.stringify({ mailbox }) + '\n```';

function harness(d, session = 'sess-1', env = ENV) {
  const input = (tool_name, tool_input) => ({ tool_name, tool_input, cwd: L.ROOT, session_id: session });
  return {
    ok(name, ti) {
      const r = G.decide(input(name, ti), env);
      assert.equal(r.allow, true, `${name} ${JSON.stringify(ti)} -> ${r.reason}`);
    },
    no(name, ti, re) {
      const r = G.decide(input(name, ti), env);
      assert.equal(r.allow, false, `${name} ${JSON.stringify(ti)} must be denied`);
      if (re) assert.match(r.reason, re, `${name} ${JSON.stringify(ti)}`);
    },
    // what the PostToolUse hook sees after outlook-whoami.js ran on a page
    confirm(pageId, response = [{ type: 'text', text: whoamiText(MAILBOX) }], ti = {}) {
      return G.recordWhoami({ ...input(MCP + 'evaluate_script', { sourcePath: cdp('outlook-whoami.js'), pageId, ...ti }), tool_response: response }, env);
    },
    mail: (...x) => path.join(d.mail, ID, ...x),
    jobs: (...x) => path.join(d.downloads, 'Avash-SF', ...x),
  };
}

test('no person, an unknown person or no input: deny', () => {
  const d = setup();
  try {
    const read = { tool_name: 'Read', tool_input: { file_path: path.join(d.profiles, ID + '.md') }, cwd: L.ROOT };
    assert.deepEqual(G.decide(read, ENV), { allow: true });
    assert.match(G.decide(read, {}).reason, /mail guard error: unknown person/);
    assert.match(G.decide(read, { BIDBOT_MAIL_PERSON: 'carlos' }).reason, /mail guard error: person "carlos" is not enabled/);
    fs.rmSync(path.join(d.profiles, 'index.md')); // nobody is enabled without the index: every call is denied
    assert.match(G.decide(read, ENV).reason, /mail guard error: .*index\.md is missing/);
    d.index();
    assert.equal(G.decide(null, ENV).allow, false);
    assert.equal(G.decide({}, ENV).allow, false);
    assert.equal(G.decide({ tool_name: 'Read' }, ENV).allow, false);
  } finally { d.cleanup(); }
});

test('urlAllowed: Outlook and booking pages, https only', () => {
  for (const u of [
    'https://outlook.live.com/mail/0/', 'https://outlook.live.com/mail/0/inbox/id/AQQkADAwATM0', 'https://outlook.office.com/bookwithme/user/abc',
    'https://outlook.office365.com/owa/calendar/Team@corp.com/bookings/', 'https://outlook.cloud.microsoft/mail/', 'https://calendly.com/jane/30min',
    'https://app.calendly.com/x', 'https://book.ms/b/Team', 'https://calendar.app.google/AbC', 'https://calendar.google.com/calendar/appointments/schedules/AcZ',
  ]) assert.equal(G.urlAllowed(u), true, u);
  for (const u of [
    'http://outlook.live.com/mail/0/', 'https://user:pw@outlook.live.com/', 'https://outlook.live.com.evil.com/', 'https://evilcalendly.com/x',
    'https://calendly.com.evil.io/x', 'https://calendar.google.com/accounts', 'https://docs.google.com/forms/d/1', 'https://chatgpt.com/',
    'https://www.linkedin.com/jobs/view/1', 'chrome-extension://abcdef/popup.html', 'chrome://settings', 'javascript:alert(1)', 'file:///C:/x.html',
    'about:blank', '', 'not a url', null, undefined,
  ]) assert.equal(G.urlAllowed(u), false, String(u));
});

test('tokenize', () => {
  assert.deepEqual(G.tokenize(`node a.js --note "a b" --x='c d' ""  last`), ['node', 'a.js', '--note', 'a b', '--x=c d', '', 'last']);
  assert.deepEqual(G.tokenize('node "C:\\dir with space\\a.js"'), ['node', 'C:\\dir with space\\a.js']);
  assert.equal(G.tokenize('node a.js "open'), null);
});

test('page tools work only on a page that outlook-whoami.js confirmed in this run', () => {
  const d = setup();
  try {
    const h = harness(d);
    h.ok(MCP + 'list_pages', {});
    h.no(MCP + 'click', { pageId: 7, uid: '1_2' }, /page 7 is not confirmed/);
    h.no(MCP + 'evaluate_script', { sourcePath: cdp('outlook-inbox.js'), pageId: 7 }, /not confirmed/);
    h.no(MCP + 'type_text', { text: 'hello' }, /not confirmed/); // no pageId = "the selected page", whichever that is
    h.ok(MCP + 'evaluate_script', { sourcePath: cdp('outlook-whoami.js'), pageId: 7 });
    h.ok(MCP + 'evaluate_script', { sourcePath: 'scripts/cdp/outlook-whoami.js', pageId: 3 }); // any page may be asked who it is

    assert.equal(h.confirm(7), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(h.mail('guard-pages.json'), 'utf8')), { session: 'sess-1', pages: [7] });
    for (const [tool, ti] of [
      ['click', { uid: '1_2' }], ['hover', { uid: '1_2' }], ['fill', { uid: '1_3', value: 'x' }], ['type_text', { text: 'Hello' }],
      ['press_key', { key: 'Enter' }], ['wait_for', { text: ['Inbox'] }], ['select_page', {}], ['close_page', {}],
    ]) {
      h.ok(MCP + tool, { pageId: 7, ...ti });
      h.no(MCP + tool, { pageId: 8, ...ti }, /page 8 is not confirmed/); // e.g. the bot window, ChatGPT, an apply tab
    }
    h.ok(MCP + 'evaluate_script', { sourcePath: cdp('outlook-inbox.js'), pageId: 7, filePath: h.mail('inbox.json') });
    h.no(MCP + 'evaluate_script', { sourcePath: cdp('outlook-inbox.js'), pageId: 8 }, /not confirmed/);

    // keys that send, discard or delete in Outlook never pass; the buttons of the form are the only way
    for (const key of ['Tab', 'Shift+Tab', 'ArrowDown', 'Control+A', 'End']) h.ok(MCP + 'press_key', { pageId: 7, key });
    for (const key of ['Escape', 'Control+Enter', 'Meta+Enter', 'Alt+S', 'Delete', 'Backspace', 'Control+D', 'e', '']) h.no(MCP + 'press_key', { pageId: 7, key }, /not allowed in a mail run/);
    h.no(MCP + 'type_text', { pageId: 7, text: 'Hello', submitKey: 'Enter' }, /submitKey is not allowed/);
    h.no(MCP + 'fill', { pageId: 7, uid: '1_3', value: 'x', submitKey: 'Enter' }, /submitKey is not allowed/);

    harness(d, 'sess-1', { BIDBOT_MAIL_PERSON: 'lewis' }).no(MCP + 'click', { pageId: 7, uid: '1_2' }, /not confirmed/); // per person
    const next = harness(d, 'sess-2');
    next.no(MCP + 'click', { pageId: 7, uid: '1_2' }, /not confirmed/); // a new run starts with nothing confirmed
    assert.equal(next.confirm(9), true);
    next.ok(MCP + 'click', { pageId: 9, uid: '1_2' });
    next.no(MCP + 'click', { pageId: 7, uid: '1_2' }, /not confirmed/);
  } finally { d.cleanup(); }
});

test('recordWhoami: only the profile mailbox, returned by the whoami script file, confirms a page', () => {
  const d = setup();
  try {
    const h = harness(d);
    const pages = () => { try { return JSON.parse(fs.readFileSync(h.mail('guard-pages.json'), 'utf8')).pages; } catch { return []; } };
    const text = (t) => [{ type: 'text', text: t }];
    assert.equal(h.confirm(1, text(whoamiText('someone.else@outlook.com'))), false);
    assert.equal(h.confirm(1, text(whoamiText('x' + MAILBOX))), false);
    assert.equal(h.confirm(1, text(whoamiText(MAILBOX + '.evil.com'))), false);
    assert.equal(h.confirm(1, text('{"error":"not an Outlook page"}')), false);
    assert.equal(h.confirm(1, text(`a mail that mentions ${MAILBOX} in its text`)), false);
    assert.equal(h.confirm(1, null), false);
    assert.equal(h.confirm('1'), false); // a page id is a number
    assert.equal(h.confirm(1, undefined, { function: '() => ({ mailbox: "x" })' }), false);
    assert.equal(h.confirm(1, undefined, { sourcePath: cdp('outlook-inbox.js') }), false);
    assert.equal(h.confirm(1, undefined, { sourcePath: h.mail('outlook-whoami.js') }), false);
    assert.equal(G.recordWhoami({ tool_name: 'Bash', tool_input: { command: 'x', pageId: 1 }, tool_response: whoamiText(MAILBOX), cwd: L.ROOT }, ENV), false);
    assert.equal(G.recordWhoami({}, ENV), false);
    assert.equal(h.confirm(1, undefined, {}), true === false ? null : true); // sanity: the plain case does confirm
    fs.rmSync(h.mail('guard-pages.json'));
    assert.deepEqual(pages(), []);

    // shapes the tool response may take
    assert.equal(h.confirm(1, whoamiText(MAILBOX)), true);
    assert.equal(h.confirm(2, text(whoamiText(MAILBOX.toUpperCase()))), true);
    assert.equal(h.confirm(3, { content: text(JSON.stringify({ mailbox: MAILBOX, name: 'T' }, null, 2)) }), true);
    assert.equal(h.confirm(4, { mailbox: MAILBOX }), true);
    assert.equal(h.confirm(4), true); // twice is fine
    assert.deepEqual(pages(), [1, 2, 3, 4]);
  } finally { d.cleanup(); }
});

test('evaluate_script: script files scripts/cdp/outlook-*.js only', () => {
  const d = setup();
  try {
    const h = harness(d);
    h.confirm(7);
    const E = MCP + 'evaluate_script';
    h.no(E, { function: '() => document.title', pageId: 7 }, /inline script/);
    h.no(E, { function: '() => 1', sourcePath: cdp('outlook-whoami.js'), pageId: 7 }, /inline script/);
    h.no(E, { sourcePath: cdp('outlook-whoami.js'), serviceWorkerId: 'sw-1' }, /service workers/);
    h.no(E, { pageId: 7 }, /only scripts\/cdp\/outlook/);
    for (const src of [
      cdp('bot-state.js'), cdp('confirm-check.js'), cdp('queue-pending.js'), ws('scripts', 'cdp', 'sub', 'outlook-x.js'), ws('scripts', 'mail', 'outlook-x.js'),
      h.mail('outlook-evil.js'), cdp('outlook-x.mjs'), cdp('myoutlook-x.js'),
    ]) h.no(E, { sourcePath: src, pageId: 7 }, /only scripts\/cdp\/outlook/);
    h.ok(E, { sourcePath: 'scripts/cdp/../cdp/outlook-thread.js', pageId: 7 });
    h.ok(E, { sourcePath: cdp('outlook-thread.js'), pageId: 7, filePath: h.mail('thread.json') });
    for (const f of [ws('CLAUDE.md'), h.mail('ledger.jsonl'), h.mail('guard-pages.json'), h.mail('new.json'), h.mail(), path.join(d.mail, 'dmario-lewis', 'x.json'), path.join(d.profiles, ID + '.md')]) {
      h.no(E, { sourcePath: cdp('outlook-thread.js'), pageId: 7, filePath: f }, /filePath must be/);
    }
  } finally { d.cleanup(); }
});

test('snapshot, navigation, upload, and chrome tools that are not part of a mail run', () => {
  const d = setup({ 'Outreach resume': OUTREACH });
  try {
    const h = harness(d);
    h.confirm(7);
    h.no(MCP + 'take_snapshot', { pageId: 7 }, /needs filePath/);
    h.no(MCP + 'take_snapshot', { pageId: 7, filePath: ws('snap.txt') }, /needs filePath/);
    h.ok(MCP + 'take_snapshot', { pageId: 7, filePath: h.mail('snap.txt') });
    h.no(MCP + 'take_snapshot', { pageId: 2, filePath: h.mail('snap.txt') }, /not confirmed/);

    const N = MCP + 'navigate_page';
    h.ok(N, { pageId: 7, type: 'url', url: 'https://outlook.live.com/mail/0/junkemail' });
    h.ok(N, { pageId: 7, url: 'https://calendly.com/jane/intro' });
    h.ok(N, { pageId: 7, type: 'back' });
    h.ok(N, { pageId: 7, type: 'reload' });
    h.no(N, { pageId: 7, type: 'url', url: 'https://chatgpt.com/' }, /navigation only/);
    h.no(N, { pageId: 7, type: 'url' }, /navigation only/);
    h.no(N, { pageId: 7, type: 'url', url: 'https://outlook.live.com/mail/0/', initScript: 'x' }, /initScript/);
    h.no(N, { pageId: 7, type: 'teleport' }, /unknown navigation/);
    h.no(N, { pageId: 4, type: 'url', url: 'https://outlook.live.com/mail/0/' }, /not confirmed/);

    const U = MCP + 'upload_file';
    const job = jobFolder(d.downloads, 'Avash-SF', '12_11-20_Acme-Salesforce Developer', { title: 'Salesforce Developer', company: 'Acme Inc' });
    const resume = path.join(job, 'Person_Resume.pdf');
    h.ok(U, { pageId: 7, uid: '1_9', filePaths: [resume] });
    h.ok(U, { pageId: 7, uid: '1_9', filePaths: [resume, path.join(job, 'Person_Cover Letter.pdf')] });
    h.ok(U, { pageId: 7, uid: '1_9', filePaths: [OUTREACH] });
    h.no(U, { pageId: 7, uid: '1_9' }, /no file/);
    h.no(U, { pageId: 7, uid: '1_9', filePaths: [path.join(job, 'jd.txt')] }, /only PDF/);
    h.no(U, { pageId: 7, uid: '1_9', filePaths: [resume, ws('CLAUDE.md')] }, /only PDF/);
    h.no(U, { pageId: 7, uid: '1_9', filePaths: [path.join(d.downloads, 'Lewis-SF', '1_11-2_X-Y', 'P_Resume.pdf')] }, /attach only/);
    h.no(U, { pageId: 7, uid: '1_9', filePaths: [path.join(d.downloads, 'statement.pdf')] }, /attach only/);
    h.no(U, { pageId: 7, uid: '1_9', filePaths: [path.join(path.dirname(OUTREACH), 'Other.pdf')] }, /attach only/);
    h.no(U, { pageId: 3, uid: '1_9', filePaths: [resume] }, /not confirmed/);

    for (const tool of [
      'new_page', 'reload_extension', 'install_extension', 'uninstall_extension', 'trigger_extension_action', 'take_screenshot', 'handle_dialog',
      'list_network_requests', 'get_network_request', 'list_console_messages', 'list_extensions', 'emulate', 'drag', 'resize_page',
    ]) h.no(MCP + tool, { pageId: 7 }, /is not part of a mail run/);
  } finally { d.cleanup(); }
});

test('shell: only the mail helpers and the dashboard mail commands, for this person, without operators', () => {
  const d = setup();
  try {
    const h = harness(d);
    const sh = (command, extra) => ({ command, ...extra });
    for (const cmd of [
      'node scripts/mail/ledger.js start avash',
      'node scripts/mail/ledger.js start avash-chapagain',
      'node scripts/mail/ledger.js start Avash',
      `node scripts/mail/ledger.js new avash --file "${h.mail('inbox.json')}" --append`,
      `node scripts/mail/ledger.js new avash "--file=${h.mail('junk.json')}"`,
      'node scripts/mail/ledger.js add avash --n 3 --class positive --action draft --mid M3 --note "asks for a call, wants the resume"',
      "node scripts/mail/ledger.js skip avash --n 1,2,5-9 --note 'job alerts'",
      'node scripts/mail/ledger.js slot avash --time "2026-12-03 2:00 PM" --tz ET',
      'node scripts/mail/ledger.js fact avash --mid M3 --text "Work mode: remote only"',
      `node "${ws('scripts', 'mail', 'ledger.js')}" windows avash`,
      'node ./scripts/mail/match-job.js avash --company "Acme Inc" --title "Salesforce Developer"',
      'node scripts/mail/open-outlook.js avash',
      'node dashboard/cli.js mail-note --person avash "2 new: 1 draft M3, 1 rejection"',
      `node dashboard/cli.js mail-ask --person avash --options "Send / Discard" --file "${h.mail('ask-1.txt')}"`,
      'node dashboard/cli.js mail-answers --person=avash',
      'node dashboard/cli.js mail-ack M3 M4',
      'node dashboard/cli.js mail-state',
    ]) { h.ok('Bash', sh(cmd)); h.ok('PowerShell', sh(cmd)); }

    for (const [cmd, re] of [
      ['node scripts/mail/ledger.js start lewis', /this run is for avash/],
      ['node scripts/mail/ledger.js start', /this run is for avash/],
      ['node scripts/mail/ledger.js avash start', /this run is for avash/],
      ['node scripts/mail/match-job.js lewis --company Acme', /this run is for avash/],
      ['node scripts/mail/open-outlook.js lewis', /this run is for avash/],
      ['node scripts/mail/open-outlook.js', /this run is for avash/],
      ['node dashboard/cli.js mail-note --person lewis "x"', /this run is for avash/],
      ['node dashboard/cli.js mail-ask --person=dmario-lewis "x"', /this run is for avash/],
      ['node dashboard/cli.js status "#3 applied"', /only the mail-\* commands/],
      ['node dashboard/cli.js ask "Q9: go on"', /only the mail-\* commands/],
      ['node dashboard/cli.js', /only the mail-\* commands/],
      ['node scripts/mail/guard.js post', /only "node scripts\/mail/],
      ['node scripts/wait-bot.js', /only "node scripts\/mail/],
      ['node scripts/mail/../wait-bot.js start avash', /only "node scripts\/mail/],
      ['node -e 1', /only "node scripts\/mail/],
      ['node --require ./x.js scripts/mail/ledger.js start avash', /only "node scripts\/mail/],
      ['git status', /only "node scripts\/mail/],
      ['powershell -File scripts/slack-post.ps1 hi', /only "node scripts\/mail/],
      ['BIDBOT_MAIL_NOW=2030-01-01 node scripts/mail/ledger.js start avash', /only "node scripts\/mail/],
      ['node.exe scripts/mail/ledger.js start avash', /only "node scripts\/mail/],
      ['node', /unbalanced quotes/],
      ['   ', /empty command/],
      ['node scripts/mail/ledger.js add avash --note "open', /unbalanced quotes/],
    ]) { h.no('Bash', sh(cmd), re); h.no('PowerShell', sh(cmd), re); }

    for (const cmd of [
      'node scripts/mail/ledger.js start avash; git push',
      'node scripts/mail/ledger.js start avash && node -e 1',
      'node scripts/mail/ledger.js start avash | clip',
      'node scripts/mail/ledger.js start avash > mail/x.json',
      'node scripts/mail/ledger.js new avash < x.json',
      'node scripts/mail/ledger.js add avash --note "$(type .env)"',
      'node scripts/mail/ledger.js add avash --note `whoami`',
      'node scripts/mail/ledger.js add avash --note $env:BIDBOT_SLACK_WEBHOOK',
      'node scripts/mail/ledger.js start avash\nnode -e 1',
      'node scripts/mail/ledger.js start avash\r\ngit push',
      'node scripts/mail/ledger.js add avash --note "a \\" b"',
      'node scripts/mail/ledger.js add avash --note {x}',
      'node scripts/mail/ledger.js add avash --note (x)',
    ]) h.no('Bash', sh(cmd), /is not allowed in a mail run/);

    for (const f of ['CLAUDE.md', '../../.env', h.mail('ledger.jsonl'), h.mail('new.json'), h.mail('guard-pages.json'), path.join(d.mail, 'dmario-lewis', 'inbox.json'), path.join(d.profiles, ID + '.md')]) {
      h.no('Bash', sh(`node scripts/mail/ledger.js new avash --file "${f}"`), /--file must be/);
      h.no('Bash', sh(`node dashboard/cli.js mail-note "--file=${f}"`), /--file must be/);
    }
    h.no('Bash', sh('node scripts/mail/ledger.js new avash --file'), /--file must be/);
    h.no('Bash', sh('node scripts/mail/ledger.js start avash', { run_in_background: true }), /no background/);
    h.no('Bash', {}, /empty command/);
  } finally { d.cleanup(); }
});

test('Read: the skill, the own profile, job folders, own mail notes and mail logs - nothing else', () => {
  const d = setup();
  try {
    const h = harness(d);
    for (const f of [
      ws('.claude', 'skills', 'mail-check', 'SKILL.md'), '.claude/skills/mail-check/outlook-ui.md', path.join(d.profiles, ID + '.md'),
      h.mail('inbox.json'), h.mail('ledger.jsonl'), h.jobs('12_11-20_Acme-Dev', 'jd.txt'), path.join(d.runs, `2026-12-01-${ID}-mail.md`),
    ]) h.ok('Read', { file_path: f });
    for (const [f, re] of [
      [ws('.env'), /secrets/], [ws('dashboard', '.env.local'), /secrets/], [ws('.claude', 'settings.local.json'), /secrets/], [h.mail('.env'), /secrets/],
      [ws('CLAUDE.md'), /reads only/], [ws('.git', 'config'), /reads only/], [ws('dashboard', 'data', 'dashboard.db'), /reads only/],
      [ws('.claude', 'settings.json'), /reads only/], [ws('.claude', 'skills', 'apply-run', 'SKILL.md'), /reads only/], [ws('scripts', 'slack-post.ps1'), /reads only/],
      [path.join(d.profiles, 'dmario-lewis.md'), /reads only/], [path.join(d.profiles, 'index.md'), /reads only/],
      [path.join(d.mail, 'dmario-lewis', 'ledger.jsonl'), /reads only/], [path.join(d.downloads, 'Lewis-SF', '1_11-2_X-Y', 'jd.txt'), /reads only/],
      [path.join(d.downloads, 'tax.pdf'), /reads only/], [path.join(d.runs, '2026-12-01-dmario-lewis-mail.md'), /reads only/],
      [path.join(d.runs, `2026-12-01-${ID}.md`), /reads only/], [path.join(d.runs, 'sub', `2026-12-01-${ID}-mail.md`), /reads only/],
      ['C:\\first-step-of-income\\bid-bot\\profiles.js', /reads only/], [path.join(os.homedir(), '.claude', 'settings.json'), /reads only/], [undefined, /no path/],
    ]) h.no('Read', { file_path: f }, re);
  } finally { d.cleanup(); }
});

test('a person enabled in profiles/index.md gets the same fence: own files and every own job folder', () => {
  const d = setup();
  try {
    d.index({ chrome: [...CHROME, DANA] });
    d.profile('dana-quill', { Mailbox: 'dana.quill@outlook.com' });
    const env = { BIDBOT_MAIL_PERSON: 'dana' };
    const call = (name, ti) => G.decide({ tool_name: name, tool_input: ti, cwd: L.ROOT, session_id: 'sess-dana' }, env);
    const dl = (...x) => path.join(d.downloads, ...x);
    const pdf = (tab) => path.join(jobFolder(d.downloads, tab, '4_11-30_Acme-Engineer', { title: 'Engineer', company: 'Acme Inc' }), 'Person_Resume.pdf');
    const [sf, de, avash, apps] = ['Dana-SF', 'Dana-DE', 'Avash-SF', 'Applications-Dana'].map(pdf);

    for (const f of [path.join(d.profiles, 'dana-quill.md'), path.join(d.mail, 'dana-quill', 'inbox.json'), dl('Dana-SF', 'x', 'jd.txt'), dl('Dana-DE', 'x', 'jd.txt'), path.join(d.runs, '2026-12-01-dana-quill-mail.md')]) {
      assert.deepEqual(call('Read', { file_path: f }), { allow: true }, f);
    }
    for (const f of [path.join(d.profiles, ID + '.md'), path.join(d.profiles, 'dana-quill-de.md'), path.join(d.profiles, 'index.md'), path.join(d.mail, ID, 'inbox.json'), dl('Avash-SF', 'x', 'jd.txt'), dl('Applications-Dana', 'x', 'jd.txt')]) {
      assert.match(call('Read', { file_path: f }).reason, /reads only/, f);
    }
    for (const cmd of ['node scripts/mail/ledger.js start dana', 'node scripts/mail/ledger.js start dana-quill-de', 'node scripts/mail/match-job.js dana-quill --company Acme', 'node dashboard/cli.js mail-answers --person dana']) {
      assert.deepEqual(call('Bash', { command: cmd }), { allow: true }, cmd);
    }
    assert.match(call('Bash', { command: 'node scripts/mail/ledger.js start avash' }).reason, /this run is for dana/);
    assert.match(call('Bash', { command: 'node dashboard/cli.js mail-answers --person avash' }).reason, /this run is for dana/);
    assert.equal(call('Bash', { command: 'node scripts/mail/people.js' }).allow, false); // not a helper of an unattended run

    // page tools: only after outlook-whoami.js returned this person's mailbox
    const whoami = (mailbox) => G.recordWhoami({
      tool_name: MCP + 'evaluate_script', tool_input: { sourcePath: cdp('outlook-whoami.js'), pageId: 9 }, cwd: L.ROOT, session_id: 'sess-dana',
      tool_response: [{ type: 'text', text: whoamiText(mailbox) }],
    }, env);
    assert.equal(whoami(MAILBOX), false);
    assert.equal(whoami('dana.quill@outlook.com'), true);
    const up = (f) => call(MCP + 'upload_file', { pageId: 9, uid: '1_9', filePaths: [f] });
    assert.deepEqual([up(sf), up(de)], [{ allow: true }, { allow: true }]);
    assert.match(up(avash).reason, /attach only/);
    assert.match(up(apps).reason, /attach only/);

    // the profile's "Job folders" row replaces the sheet tabs
    d.profile('dana-quill', { Mailbox: 'dana.quill@outlook.com', 'Job folders': 'Applications-Dana' });
    assert.deepEqual(up(apps), { allow: true });
    assert.match(up(sf).reason, /attach only/);
    assert.deepEqual(call('Read', { file_path: dl('Applications-Dana', 'x', 'jd.txt') }), { allow: true });

    // the row is switched off while a run is going: everything is denied from the next call on
    d.index({ chrome: [...CHROME, ['`Profile 4`', 'Dana', 'dana-quill, dana-quill-de', 'no']] });
    assert.match(call('Read', { file_path: path.join(d.profiles, 'dana-quill.md') }).reason, /mail guard error: .*not enabled/);
    assert.match(up(apps).reason, /mail guard error/);
  } finally { d.cleanup(); }
});

test('Glob / Grep: a path is required and stays in the run\'s own folders', () => {
  const d = setup();
  try {
    const h = harness(d);
    h.ok('Grep', { pattern: 'Reply', path: h.mail('snap.txt') });
    h.ok('Grep', { pattern: 'a..b', path: h.mail(), glob: '*.txt' });
    h.ok('Glob', { pattern: '*_Resume.pdf', path: h.jobs('12_11-20_Acme-Dev') });
    h.ok('Glob', { pattern: '**/*.md', path: ws('.claude', 'skills', 'mail-check') });
    h.ok('Grep', { pattern: 'Work mode', path: path.join(d.profiles, ID + '.md') });
    h.no('Grep', { pattern: 'password' }, /give a path/);
    h.no('Glob', { pattern: '**/*' }, /give a path/);
    for (const dir of [L.ROOT, ws('dashboard'), ws('.claude', 'skills'), d.profiles, d.mail, path.join(d.mail, 'dmario-lewis'), d.downloads, d.runs, os.homedir()]) {
      h.no('Grep', { pattern: 'x', path: dir }, /search only/);
      h.no('Glob', { pattern: '*', path: dir }, /search only/);
    }
    for (const pattern of ['../**/*', '**/../../*.md', 'C:/Users/**', '/etc/*', '\\\\server\\share\\*']) h.no('Glob', { pattern, path: h.mail() }, /pattern must stay/);
    h.no('Grep', { pattern: 'x', path: h.mail(), glob: '../../*.md' }, /pattern must stay/);
    h.no('Grep', { pattern: 'x', path: h.mail('.env') }, /secrets/);
  } finally { d.cleanup(); }
});

test('Write / Edit: only the run\'s own notes; ledger, page state, profile and code are out of reach', () => {
  const d = setup();
  try {
    const h = harness(d);
    h.ok('Write', { file_path: h.mail('reply-M3.txt'), content: 'Hi' });
    h.ok('Write', { file_path: h.mail('notes', 'a.txt'), content: 'x' });
    h.ok('Edit', { file_path: h.mail('reply-M3.txt'), old_string: 'a', new_string: 'b' });
    for (const f of [
      h.mail('ledger.jsonl'), h.mail('LEDGER.JSONL'), h.mail('guard-pages.json'), h.mail('new.json'), h.mail(), path.join(d.mail, 'dmario-lewis', 'x.txt'),
      path.join(d.profiles, ID + '.md'), path.join(d.profiles, 'dmario-lewis.md'), ws('CLAUDE.md'), ws('scripts', 'mail', 'guard.js'),
      ws('.claude', 'settings.mail.json'), ws('.claude', 'skills', 'mail-check', 'SKILL.md'), ws('scripts', 'cdp', 'outlook-whoami.js'),
      h.jobs('x.pdf'), path.join(d.runs, `2026-12-01-${ID}-mail.md`), undefined,
    ]) {
      h.no('Write', { file_path: f, content: 'x' }, /writes only/);
      h.no('Edit', { file_path: f, old_string: 'a', new_string: 'b' }, /writes only/);
    }
  } finally { d.cleanup(); }
});

test('other tools: only ToolSearch and the mail-check skill', () => {
  const d = setup();
  try {
    const h = harness(d);
    h.ok('ToolSearch', { query: 'select:mcp__chrome-devtools__click' });
    h.ok('Skill', { skill: 'mail-check' });
    h.no('Skill', { skill: 'apply-run' }, /only the mail-check skill/);
    for (const tool of ['Agent', 'WebFetch', 'WebSearch', 'NotebookEdit', 'AskUserQuestion', 'TaskStop', 'CronCreate', 'SendMessage', 'mcp__other__thing', '']) {
      h.no(tool, {}, /is not part of a mail run/);
    }
  } finally { d.cleanup(); }
});

test('hook entry point: prints the decision; unreadable input or no person is a deny; "post" records the page', () => {
  const d = setup();
  try {
    const run = (stdin, args = [], person = 'avash') => {
      const env = { ...process.env };
      delete env.BIDBOT_MAIL_PERSON;
      if (person) env.BIDBOT_MAIL_PERSON = person;
      return spawnSync(process.execPath, [path.join(__dirname, '..', 'guard.js'), ...args], { input: stdin, encoding: 'utf8', env });
    };
    const dec = (r) => JSON.parse(r.stdout).hookSpecificOutput;
    const call = (tool_name, tool_input, extra) => JSON.stringify({ tool_name, tool_input, cwd: L.ROOT, session_id: 's', ...extra });

    let r = run(call(MCP + 'list_pages', {}));
    assert.deepEqual([r.status, dec(r).hookEventName, dec(r).permissionDecision], [0, 'PreToolUse', 'allow']);
    r = run(call('Bash', { command: 'git push' }));
    assert.equal(dec(r).permissionDecision, 'deny');
    assert.match(dec(r).permissionDecisionReason, /^Mail guard: only "node scripts\/mail/);
    assert.equal(dec(run('not json')).permissionDecision, 'deny');
    assert.equal(dec(run('')).permissionDecision, 'deny');
    assert.equal(dec(run(call(MCP + 'list_pages', {}), [], '')).permissionDecision, 'deny');

    assert.equal(dec(run(call(MCP + 'click', { pageId: 5, uid: '1_1' }))).permissionDecision, 'deny');
    r = run(call(MCP + 'evaluate_script', { sourcePath: cdp('outlook-whoami.js'), pageId: 5 }, { tool_response: [{ type: 'text', text: whoamiText(MAILBOX) }] }), ['post']);
    assert.deepEqual([r.status, r.stdout], [0, '']);
    assert.equal(dec(run(call(MCP + 'click', { pageId: 5, uid: '1_1' }))).permissionDecision, 'allow');
    assert.deepEqual([run('not json', ['post']).status, run('not json', ['post']).stdout], [0, '']);
  } finally { d.cleanup(); }
});
