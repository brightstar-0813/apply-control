'use strict';
// Token usage per apply. Reads (read-only) the main session transcript and its subagent
// transcripts (<dir>/<session>/subagents/*.jsonl), dedupes API calls by message id, and
// books each call's usage to the job named in the agent's current status line
// ("Avash · All · #24 Acme (Greenhouse) - …" → "Avash #24"). No row in the status → "overhead".
const fs = require('node:fs');
const path = require('node:path');

const MAX_JOBS = 300;

function jobKeyOf(status) {
  const s = String(status || '');
  const person = (s.match(/\b(Avash|Lewis)\b/i) || [])[1];
  const row = (s.match(/#(\d+)/) || [])[1];
  const P = person ? person[0].toUpperCase() + person.slice(1).toLowerCase() : '';
  if (!row) return { key: `${P || 'Session'} overhead`, person: P, row: null, label: 'Preflight, queue review, polling between rows' };
  // label: text after "#<row>" up to " - " (company / site)
  const after = s.slice(s.indexOf('#' + row) + row.length + 1).split(/\s+[-–—]\s+/)[0].trim();
  return { key: `${P} #${row}`.trim(), person: P, row: Number(row), label: after.slice(0, 80) };
}

function usageOf(u) {
  return { in: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 };
}

// Pure aggregator (tested): state = { jobs: {key: {...}}, seen: [ids] }
function createBook(load, save) {
  const st = load() || { jobs: {} };
  if (!st.lastTs) st.lastTs = Date.now(); // first run: don't book older history
  const seen = new Set();
  let dirty = false;
  function add(job, u, ts, sub) {
    const j = st.jobs[job.key] || (st.jobs[job.key] = { key: job.key, person: job.person, row: job.row, label: job.label,
      in: 0, cw: 0, cr: 0, out: 0, calls: 0, subCalls: 0, maxCtx: 0, first: ts, last: ts });
    if (job.label && job.row) j.label = job.label;
    j.in += u.in; j.cw += u.cw; j.cr += u.cr; j.out += u.out; j.calls += 1; if (sub) j.subCalls += 1;
    j.maxCtx = Math.max(j.maxCtx, u.in + u.cw + u.cr); j.last = Math.max(j.last, ts);
    dirty = true;
  }
  return {
    // one transcript line; returns true if counted
    line(o, status, sub) {
      if (!o || o.type !== 'assistant' || !o.message || !o.message.usage) return false;
      const id = o.message.id || o.uuid; if (!id || seen.has(id)) return false;
      const ts = Date.parse(o.timestamp || '') || Date.now();
      seen.add(id); if (seen.size > 20000) seen.clear();
      if (ts <= st.lastTs - 120000) return false; // booked before a restart (2 min slack for subagents)
      add(jobKeyOf(typeof status === 'function' ? status(ts) : status), usageOf(o.message.usage), ts, sub);
      st.lastTs = Math.max(st.lastTs, ts);
      return true;
    },
    flush() {
      if (!dirty) return false;
      const keys = Object.keys(st.jobs);
      if (keys.length > MAX_JOBS) keys.sort((a, b) => st.jobs[a].last - st.jobs[b].last).slice(0, keys.length - MAX_JOBS).forEach((k) => delete st.jobs[k]);
      save(st); dirty = false; return true;
    },
    list(limit = 40) {
      return Object.values(st.jobs).sort((a, b) => b.last - a.last).slice(0, limit)
        .map((j) => ({ ...j, total: j.in + j.cw + j.cr + j.out, avgCtx: j.calls ? Math.round((j.in + j.cw + j.cr) / j.calls) : 0 }));
    },
    reset() { st.jobs = {}; dirty = true; },
  };
}

// getStatus(ts) → the status line that was current at ts.
// Multi-file tailer: main transcript + its subagents folder. Only new bytes are read
// (files seen for the first time start at their end, so history isn't re-booked).
function createTokenTailer({ getPath, getStatus, book, onChange, intervalMs = 5000 }) {
  const files = new Map(); // path -> { offset, rest }
  function readNew(p, sub) {
    let size; try { size = fs.statSync(p).size; } catch { return; }
    let f = files.get(p);
    if (!f) { f = { offset: size, rest: '' }; files.set(p, f); return; }
    if (size < f.offset) { f.offset = 0; f.rest = ''; }
    if (size === f.offset) return;
    const len = Math.min(size - f.offset, 16 * 1024 * 1024);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, len, f.offset); } finally { fs.closeSync(fd); }
    f.offset += len;
    const lines = (f.rest + buf.toString('utf8')).split('\n');
    f.rest = lines.pop();
    for (const l of lines) {
      if (!l.includes('"usage"')) continue;
      try { book.line(JSON.parse(l), getStatus, sub); } catch { /* bad line */ }
    }
  }
  function tick() {
    const main = getPath(); if (!main || !fs.existsSync(main)) return;
    readNew(main, false);
    const subDir = path.join(path.dirname(main), path.basename(main, '.jsonl'), 'subagents');
    let names = []; try { names = fs.readdirSync(subDir).filter((n) => n.endsWith('.jsonl')); } catch { /* none */ }
    for (const n of names) {
      const p = path.join(subDir, n);
      if (!files.has(p)) files.set(p, { offset: 0, rest: '' }); // new subagent: count from its start
      readNew(p, true);
    }
    if (book.flush() && onChange) onChange();
  }
  const timer = setInterval(() => { try { tick(); } catch { /* keep running */ } }, intervalMs);
  timer.unref();
  return { tick, stop: () => clearInterval(timer) };
}

module.exports = { jobKeyOf, createBook, createTokenTailer };
