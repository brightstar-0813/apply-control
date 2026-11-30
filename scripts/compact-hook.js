'use strict';
// Context compaction helpers (.claude/settings.json hooks). The context is compacted at ~150k tokens
// (autoCompactWindow), so the state of an apply session must survive in the summary and in the run log.
//   node scripts/compact-hook.js pre    PreCompact: stdout = what the summary must keep
//   node scripts/compact-hook.js post   SessionStart (compact): stdout = reminder added after a compaction
// Never fails the session: always exits 0.
const fs = require('node:fs');
const path = require('node:path');
try {
  if (process.argv[2] === 'pre') {
    console.log([
      'If this is a job-application (Bid Bot) session, the summary must keep, verbatim where short:',
      '- person, Chrome profile, bot page id, service-worker id, ChatGPT / Outlook / dashboard page ids, scratchpad dir;',
      '- batch mode, source filter, cap and every other session override the user gave;',
      '- the row being worked (number, company, site, state) and a running subagent, if any;',
      '- rows on hold: row, company, blocker, Q<n>, tab id;',
      '- every open Q<n>, and every user answer or decision of this session with its Q<n>;',
      '- the bot-fix backlog, uncommitted or unpushed changes, a pending extension reload;',
      '- counters (applied / skipped / error / pending) and the run-log path.',
      'Drop tool output and the form details of finished rows.',
    ].join('\n'));
  } else {
    const runs = path.join(__dirname, '..', 'runs');
    let log = '';
    try {
      log = fs.readdirSync(runs).filter((n) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(n) && !/handover/.test(n))
        .map((n) => ({ n, t: fs.statSync(path.join(runs, n)).mtimeMs })).sort((a, b) => b.t - a.t)[0].n;
    } catch { /* no run log yet */ }
    console.log('[Context was compacted] If you are in an apply session, its state lives outside your context: ' +
      'in ONE message read the last 40 lines of ' + (log ? 'runs/' + log : "today's run log in runs/") +
      ', run bot-state.js (bot-operate script A) and `node dashboard/cli.js state`, then continue the loop in apply-run section 3 ' +
      '(invoke the apply-run skill again if its text is no longer in your context).');
  }
} catch { /* never break the session */ }
process.exitCode = 0;
