'use strict';
// Minimal Chrome DevTools Protocol client for scripts/mail/precheck.js: the same browser endpoint the
// chrome-devtools MCP attaches to (--autoConnect reads "DevToolsActivePort" in Chrome's user data folder).
// Chrome may show "Allow remote debugging?" for a new client; logon task BidBotAllowRemoteDebugging clicks it.
// Uses Node's built-in WebSocket (Node 22+). Nothing here reads cookies, storage values or mail bodies.
const fs = require('node:fs');
const path = require('node:path');

function userDataRoot() {
  const root = process.env.BIDBOT_CHROME_USER_DATA
    || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data'));
  if (!root) throw new Error('Chrome user data folder not found (set BIDBOT_CHROME_USER_DATA)');
  return root;
}

// "9222\n/devtools/browser/<id>" -> ws://127.0.0.1:9222/devtools/browser/<id>
function endpoint(root = userDataRoot()) {
  let text;
  try { text = fs.readFileSync(path.join(root, 'DevToolsActivePort'), 'utf8'); } catch { throw new Error('Chrome remote debugging is off (no DevToolsActivePort file)'); }
  const [port, wsPath] = text.split(/\r?\n/).map((s) => s.trim());
  if (!/^\d+$/.test(port || '') || !/^\/devtools\/browser\//.test(wsPath || '')) throw new Error('DevToolsActivePort has an unexpected format');
  return `ws://127.0.0.1:${port}${wsPath}`;
}

function connect(url = endpoint(), { timeoutMs = 60000 } = {}) {
  if (typeof WebSocket !== 'function') throw new Error('this Node has no built-in WebSocket (Node 22+ needed)');
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const waiting = new Map();
    const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('Chrome did not accept the DevTools connection in time (remote-debugging prompt not allowed?)')); }, timeoutMs);
    ws.onerror = () => { clearTimeout(timer); reject(new Error('cannot connect to Chrome DevTools at ' + url.replace(/\/devtools.*/, ''))); };
    ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('DevTools connection closed')); waiting.clear(); };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id == null || !waiting.has(msg.id)) return;
      const w = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(`${w.method}: ${msg.error.message}`)); else w.resolve(msg.result || {});
    };
    ws.onopen = () => {
      clearTimeout(timer);
      const send = (method, params = {}, sessionId, { timeout = 90000 } = {}) => new Promise((res, rej) => {
        const n = ++id;
        const t = setTimeout(() => { waiting.delete(n); rej(new Error(`${method}: no answer in ${Math.round(timeout / 1000)} s`)); }, timeout);
        waiting.set(n, { method, resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
        ws.send(JSON.stringify(sessionId ? { id: n, method, params, sessionId } : { id: n, method, params }));
      });
      resolve({ send, close: () => { try { ws.close(); } catch { /* ignore */ } } });
    };
  });
}

// Runs one of the scripts/cdp/*.js page scripts (a function expression) in a page session; returns its value.
async function runPageScript(cdp, sessionId, file, timeout = 90000) {
  const src = fs.readFileSync(file, 'utf8');
  const r = await cdp.send('Runtime.evaluate', { expression: `(${src}\n)()`, awaitPromise: true, returnByValue: true }, sessionId, { timeout });
  if (r.exceptionDetails) throw new Error(`${path.basename(file)}: ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text}`.slice(0, 300));
  return r.result ? r.result.value : undefined;
}

module.exports = { endpoint, connect, runPageScript, userDataRoot };
