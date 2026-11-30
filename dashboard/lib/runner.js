'use strict';
// Phase 4: headless Claude Code runs started from the dashboard (`claude -p`, optionally --resume).
// Uses the logged-in Claude Code account of this Windows user (no API key, no extra cost).
// Hooks from .claude/settings.json still fire, so a headless run shows up in the dashboard
// and obeys Pause / Stop / approval gates exactly like the VS Code session.
//
// Two instances exist (server.js): the main runner ("Headless run", env BIDBOT_DASH_RUNNER=1) and
// the mail runner ("Mail run", lib/mail.js: own settings file, own env, watchdog).
const { spawn } = require('node:child_process');
const { findClaude } = require('./config');

// label   - feed text ("Headless run" / "Mail run")
// baseEnv - env set for every run of this instance, merged over process.env (a null value removes the key)
// spawnFn - test seam
function createRunner({ cfg, onEvent, onSession, onExit, label = 'Headless run', baseEnv = { BIDBOT_DASH_RUNNER: '1' }, spawnFn = spawn }) {
  let child = null, info = null;

  function running() { return !!child; }
  function status() { return child ? { running: true, ...info } : { running: false, last: info }; }

  // args: extra CLI args (appended) · env: merged over baseEnv · permissionMode: overrides cfg.runner.permissionMode
  // maxMs: watchdog, kills the run and sets info.timedOut · label: overrides the instance label for this run
  function start({ prompt, resume, args: extraArgs, env, permissionMode, maxMs, label: runLabel }) {
    const name = runLabel || label;
    if (child) throw new Error(`A ${name.toLowerCase()} is already active`);
    const exe = findClaude(cfg);
    if (!exe) throw new Error('Claude Code binary not found (VS Code extension)');
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose',
      '--permission-mode', permissionMode || cfg.runner.permissionMode || 'auto'];
    if (resume) args.push('--resume', resume);
    if (Array.isArray(extraArgs)) args.push(...extraArgs.map(String));
    const childEnv = { ...process.env, ...(baseEnv || {}), ...(env || {}) };
    for (const k of Object.keys(childEnv)) if (childEnv[k] == null) delete childEnv[k];

    const proc = spawnFn(exe, args, { cwd: cfg.runner.cwd, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child = proc;
    const run = { pid: proc.pid, started: Date.now(), resume: resume || null, prompt: prompt.slice(0, 300), session: resume || null };
    info = run;
    onEvent({ kind: 'runner', summary: `${name} started${resume ? ' (resume ' + resume.slice(0, 8) + ')' : ''}: ${prompt.slice(0, 120)}` });

    let buf = '', errTail = '', finished = false;
    let watchdog = null;
    if (maxMs > 0) {
      watchdog = setTimeout(() => { if (child === proc) { run.timedOut = true; kill(); } }, maxMs);
      if (watchdog.unref) watchdog.unref();
    }
    function finish(code) {
      if (finished) return;
      finished = true;
      if (watchdog) clearTimeout(watchdog);
      const done = { ...run, ended: Date.now(), code, error: code ? errTail.trim().slice(-600) : null };
      if (child === proc) { child = null; info = done; }
      onEvent({ kind: 'runner', summary: `${name} ended (exit ${code})${done.timedOut ? ' - timed out' : ''}${done.error ? ': ' + done.error.slice(0, 200) : ''}`, ok: code === 0 });
      onExit(done);
    }

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        let o; try { o = JSON.parse(l); } catch { continue; }
        if (o.type === 'system' && o.subtype === 'init' && o.session_id) { run.session = o.session_id; if (onSession) onSession(o.session_id); }
        if (o.type === 'result') { run.result = { is_error: !!o.is_error, subtype: o.subtype, cost: o.total_cost_usd }; }
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d) => { errTail = (errTail + d).slice(-2000); });
    proc.on('error', (e) => {
      errTail += '\n' + e.message;
      if (proc.pid == null) finish(-1); // spawn itself failed: no 'exit' will follow
    });
    proc.on('exit', (code) => finish(code));
    return info;
  }

  function kill() {
    if (!child) return false;
    const pid = child.pid;
    if (process.platform === 'win32') spawnFn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    else child.kill('SIGTERM');
    return true;
  }

  return { start, kill, running, status };
}

module.exports = { createRunner };
