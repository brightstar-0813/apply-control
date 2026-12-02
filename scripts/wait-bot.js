'use strict';
// ONE blocking wait for the main apply session. Prints one JSON line and exits when something needs it:
//   node scripts/wait-bot.js <person> [maxMinutes=9]              batch paused / complete / offline / rate limit
//   node scripts/wait-bot.js <person> [maxMinutes=9] --subagent   the hand-off subagent finished (SubagentStop hook)
//   node scripts/wait-bot.js <person> [maxMinutes=9] --messages-only
// Every mode also ends on a dashboard message; the PostToolUse hook attaches that message to this
// command's result as "[Mission Control] ..." context, so no extra `cli.js wait` call is needed.
// Read-only: polls Mission Control's /cli/bots + /cli/state.
//
// Run it in the FOREGROUND (tool timeout 600000, maxMinutes <= 9): the result comes back in the same turn.
// A background run costs two extra model calls per wait (the turn-end message, then the wake-up), so use
// run_in_background (maxMinutes up to 60) only in a quiet build phase where nothing needs you for an hour.
const config = require('../dashboard/lib/config');
const cfg = config.load();
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const pos = args.filter((a) => !a.startsWith('--'));
const who = new RegExp(pos[0] || 'avash', 'i');
const MAX_MIN = Number(pos[1]) > 0 ? Number(pos[1]) : 9;
// --messages-only: wake only on a dashboard message
const MSG_ONLY = flags.has('--messages-only');
// --subagent: a paused row is with a subagent; wake when it finishes (its hand-back is then waiting for you)
const SUBAGENT = flags.has('--subagent');
const STEP_MS = SUBAGENT ? 5000 : 20000;
const t0 = Date.now();
const headers = { 'X-Hook-Token': cfg.hookToken };
let offlineSince = 0, last = '', counters = null, notRunning = 0;
async function tick() {
  let bots = null;
  if (!SUBAGENT && !MSG_ONLY) {
    try { bots = await (await fetch(`http://127.0.0.1:${cfg.port}/cli/bots`, { headers })).json(); }
    catch (e) { last = 'dashboard unreachable: ' + e.message; return null; }
  }
  try {
    const st = await (await fetch(`http://127.0.0.1:${cfg.port}/cli/state`, { headers })).json();
    if (st.pendingMessages > 0) return 'dashboard message: see the [Mission Control] lines attached to this result (none there -> node dashboard/cli.js wait --timeout 1)';
    if (SUBAGENT && (st.subagentStopTs || 0) > t0) return 'subagent finished: its hand-back comes with this result (not there -> another session\'s subagent ended: run this wait again)';
  } catch (e) { if (SUBAGENT || MSG_ONLY) last = 'dashboard unreachable: ' + e.message; }
  if (SUBAGENT || MSG_ONLY) return null;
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
  // "Apply Q&A: Codex failed (… 429: rate limit …). Retrying Codex / Falling back to AI tab…" is the bot's
  // own fallback for one screening question: the batch keeps running (12-01), so it is not a stop
  const qaFallback = /^Apply Q&A: Codex failed/i.test(st) && /Retrying Codex|Falling back/i.test(st);
  if (!cooling && !qaFallback && /rate.?limit|too many requests/i.test(st)) return st;
  if (bt.paused) return 'batch paused: ' + st;
  // running=false flickers between steps (11-29: 'Apply: apply.workable.com …') → need 2 ticks in a row
  notRunning = bt.running === false && !cooling ? notRunning + 1 : 0;
  if (notRunning >= 2) return 'batch not running: ' + st;
  return null;
}
(async () => {
  // The old 'Batch paused' status lingers a few seconds after Start → first check after 30 s (2026-11-29).
  if (!MSG_ONLY && !SUBAGENT) await new Promise((res) => setTimeout(res, 30000));
  for (;;) {
    const why = await tick();
    const waitedMin = Math.round((Date.now() - t0) / 60000);
    if (why) { console.log(JSON.stringify({ stopped: true, why, counters, waitedMin })); return; }
    if (Date.now() - t0 > MAX_MIN * 60e3) { console.log(JSON.stringify({ stopped: false, why: SUBAGENT ? 'subagent still working' : 'still running', last, counters, waitedMin })); return; }
    await new Promise((res) => setTimeout(res, STEP_MS));
  }
})();
