#!/usr/bin/env node
'use strict';
// Agent-side CLI for Mission Control (always allowed by the hook, even while paused).
//   node dashboard/cli.js status "Avash · Dice · row #24 Acme - filling Greenhouse form"
//   node dashboard/cli.js say "text"            (or: say --file msg.txt) - post to the inbox; a Q<n> becomes a card
//   node dashboard/cli.js wait [--timeout 600]   - block until the user sends a dashboard message, print it
//   node dashboard/cli.js tag "Lewis #26 Turing"  - quiet job marker for the tokens table (not shown on the dashboard)
//   node dashboard/cli.js tokens [n]            - tokens per apply (last n jobs), for the run log
//   node dashboard/cli.js state                  - JSON state (paused, open questions, ...)
//   node dashboard/cli.js setup-code             - first-run code for the password page (local only)
// Mail lane (mail runs only; --person defaults to env BIDBOT_MAIL_PERSON; flags are not part of the text):
//   node dashboard/cli.js mail-note [--alert] [--person p] <text | --file f>   - note in the chat + feed; --alert also pings Slack
//   node dashboard/cli.js mail-ask --person p [--options "Send / Discard"] <text | --file f>   - new M<n> card; prints the M<n> only
//   node dashboard/cli.js mail-answers [--person p]   - the user's answers to M<n> cards, JSON {"answers":[{mid,person,answer,ts}]}
//   node dashboard/cli.js mail-ack M3 [M4 ...]        - remove handled answers
//   node dashboard/cli.js mail-state                  - JSON state of the mail lane
const fs = require('node:fs');
const http = require('node:http');
const config = require('./lib/config');

const cfg = config.load();
const [cmd, ...rest] = process.argv.slice(2);

function call(method, path, body, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: cfg.port, path, method, timeout: timeoutMs, agent: false,
      headers: { 'X-Hook-Token': cfg.hookToken, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) } }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (c) => { s += c; });
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve({ raw: s }); } });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.end(data || undefined);
  });
}

function textArg() {
  const i = rest.indexOf('--file');
  if (i >= 0) return fs.readFileSync(rest[i + 1], 'utf8');
  return rest.join(' ');
}

// Takes a flag out of the args (with its value when hasValue), so it never ends up in the text.
function takeFlag(name, hasValue) {
  const i = rest.indexOf(name);
  if (i < 0) return undefined;
  const v = hasValue ? rest[i + 1] : true;
  rest.splice(i, hasValue ? 2 : 1);
  return v;
}
function mailPerson() { return takeFlag('--person', true) || process.env.BIDBOT_MAIL_PERSON || undefined; }
function fail(r) { console.error('error: ' + ((r && r.error) || 'unexpected answer from Mission Control')); process.exitCode = 2; }

(async () => {
  try {
    switch (cmd) {
      case 'status': await call('POST', '/cli/status', { text: textArg() }); console.log('ok'); break;
      case 'tag': await call('POST', '/cli/tag', { text: textArg() }); console.log('ok'); break;
      case 'say': await call('POST', '/cli/say', { text: textArg() }); console.log('ok'); break;
      case 'wait': {
        const i = rest.indexOf('--timeout');
        const t = i >= 0 ? Number(rest[i + 1]) : 600;
        const r = await call('GET', `/cli/wait?timeout=${t}`, null, (t + 15) * 1000);
        if (r.messages && r.messages.length) {
          console.log('Messages from the user (dashboard):');
          for (const m of r.messages) console.log('- ' + m.text);
        } else console.log('(no dashboard message within ' + t + ' s)');
        break;
      }
      case 'tokens': {
        const r = await call('GET', '/cli/tokens?limit=' + (Number(rest[0]) || 15));
        const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k');
        for (const j of r.jobs || []) console.log(`${j.key.padEnd(16)} ${String(j.calls).padStart(4)} calls  ctx ${k(j.avgCtx).padStart(5)}  new ${k(j.in + j.cw + j.out).padStart(6)}  total ${k(j.total).padStart(6)}  ${j.label || ''}`);
        break;
      }
      case 'state': console.log(JSON.stringify(await call('GET', '/cli/state'), null, 2)); break;
      case 'bots': console.log(JSON.stringify(await call('GET', '/cli/bots'), null, 2)); break;
      case 'setup-code':
        if (cfg.passwordHash) console.log('Password already set. To reset it, delete passwordHash in ' + config.CONFIG_FILE + ' and restart the server.');
        else console.log(`Open http://localhost:${cfg.port} on this server and enter setup code: ${cfg.setupToken}`);
        break;
      case 'mail-note': {
        const alert = !!takeFlag('--alert', false);
        const person = mailPerson();
        const r = await call('POST', '/cli/mail-note', { text: textArg(), alert, person });
        if (r && r.ok) console.log('ok'); else fail(r);
        break;
      }
      case 'mail-ask': {
        const person = mailPerson();
        const o = takeFlag('--options', true);
        const options = o ? String(o).split(/\s+\/\s+|\s*\|\s*/).map((s) => s.trim()).filter(Boolean) : undefined;
        const r = await call('POST', '/cli/mail-ask', { person, text: textArg(), options });
        if (r && r.ok && r.mid) console.log(r.mid); else fail(r);
        break;
      }
      case 'mail-answers': {
        const person = mailPerson();
        const r = await call('GET', '/cli/mail-answers' + (person ? '?person=' + encodeURIComponent(person) : ''));
        if (r && Array.isArray(r.answers)) console.log(JSON.stringify({ answers: r.answers })); else fail(r);
        break;
      }
      case 'mail-ack': {
        const mids = rest.filter((a) => /^M\d+$/i.test(a)).map((a) => a.toUpperCase());
        if (!mids.length) { console.error('usage: cli.js mail-ack M3 [M4 ...]'); process.exitCode = 2; break; }
        const r = await call('POST', '/cli/mail-ack', { mids });
        if (r && r.ok) console.log('ok ' + r.n); else fail(r);
        break;
      }
      case 'mail-state': console.log(JSON.stringify(await call('GET', '/cli/mail-state'), null, 2)); break;
      default:
        console.log('usage: cli.js status|tag|say|wait|state|tokens|bots|setup-code|mail-note|mail-ask|mail-answers|mail-ack|mail-state');
        process.exitCode = 2;
    }
  } catch (e) {
    console.log('Mission Control not reachable (' + e.message + '). Start it: powershell -File dashboard/start.ps1');
    process.exitCode = 1;
  }
})();
