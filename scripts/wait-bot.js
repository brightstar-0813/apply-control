'use strict';
// Wait until a person's bot batch stops running (paused / complete / offline), then print why and exit.
// Also stops when the user sends a dashboard message (read it with `cli.js wait --timeout 1`), so ONE
// background wait covers both wake-up sources. Read-only: polls Mission Control's /cli/bots + /cli/state.
// Usage: node scripts/wait-bot.js <person> [maxMinutes=9] [--messages-only]. Run with run_in_background: up to 60 is fine
// there (fewer idle wake-ups = fewer model calls); in the foreground keep it under 10.
const config = require('../dashboard/lib/config');
const cfg = config.load();
const who = new RegExp(process.argv[2] || 'avash', 'i');
const MAX_MIN = Number(process.argv[3] || 9);
// --messages-only: wake only on a dashboard message (use while a paused row is with a subagent)
const MSG_ONLY = process.argv.includes('--messages-only');
const t0 = Date.now();
let offlineSince = 0, last = '', counters = null, notRunning = 0;
async function tick() {
  let bots;
  try {
    const r = await fetch(`http://127.0.0.1:${cfg.port}/cli/bots`, { headers: { 'X-Hook-Token': cfg.hookToken } });
    bots = await r.json();
  } catch (e) { last = 'dashboard unreachable: ' + e.message; return null; }
  try {
    const st = await (await fetch(`http://127.0.0.1:${cfg.port}/cli/state`, { headers: { 'X-Hook-Token': cfg.hookToken } })).json();
    if (st.pendingMessages > 0) return 'dashboard message waiting (read: node dashboard/cli.js wait --timeout 1)';
  } catch { /* state optional */ }
  if (MSG_ONLY) return null;
  const b = bots.find((x) => who.test(String(x.person) + String(x.label)));
  if (!b || !b.online) {
    offlineSince = offlineSince || Date.now();
    return Date.now() - offlineSince > 120e3 ? 'bot window offline for 2 min' : null;
  }
  offlineSince = 0;
  const st = String(b.status || ''); const bt = b.batch || {};
  last = st; counters = b.counters;
  const cooling = /Cooling down/i.test(st); // its text contains "rate-limit protection"
  if (/Batch paused|Batch complete/i.test(st)) return st;
  if (!cooling && /rate.?limit|too many requests/i.test(st)) return st;
  if (bt.paused) return 'batch paused: ' + st;
  // running=false flickers between steps (11-29: 'Apply: apply.workable.com …') → need 2 ticks in a row
  notRunning = bt.running === false && !cooling ? notRunning + 1 : 0;
  if (notRunning >= 2) return 'batch not running: ' + st;
  return null;
}
(async () => {
  // The old 'Batch paused' status lingers a few seconds after Start → first check after 30 s (2026-11-29).
  if (!MSG_ONLY) await new Promise((res) => setTimeout(res, 30000));
  for (;;) {
    const why = await tick();
    const waitedMin = Math.round((Date.now() - t0) / 60000);
    if (why) { console.log(JSON.stringify({ stopped: true, why, counters, waitedMin })); return; }
    if (Date.now() - t0 > MAX_MIN * 60e3) { console.log(JSON.stringify({ stopped: false, why: 'still running', last, counters, waitedMin })); return; }
    await new Promise((res) => setTimeout(res, 20000));
  }
})();
