'use strict';
const crypto = require('node:crypto');
// Bot bridge registry: each open BrightStar Bid Bot window (one per Chrome profile) syncs its
// state here every ~2 s and picks up commands the user queued from the dashboard.
// The bridge executes commands by clicking the bot's own controls (see bot: dashboard-bridge.js).

const COMMANDS = {
  // id: [label, needsConfirm]
  loadSheet: ['Load from sheet', false],
  start: ['Start batch', true],
  pause: ['Pause batch', false],
  skip: ['Skip current row', true],
  resume: ['Resume batch', false],
  stop: ['Stop batch', true],
  filter: ['Set source filter', false],
  batchMode: ['Set batch mode', false],
  autoSubmit: ['Set allow auto submit', true],
  autofill: ['Set autofill', false],
  person: ['Switch person', true],
  rowApply: ['Apply row', true],
  rowMarkApplied: ['Mark row applied', true],
  rowRemove: ['Remove row', true],
  captureTab: ['Set capture tab', false],
  sheetUrl: ['Set jobs sheet link', false],
  refresh: ['Refresh state', false],
};
const NEVER_FILTERS = /linkedin/i; // CLAUDE.md rule 11
// Only enabled people (apply-control profiles/index.md). Other bot persons are never offered.
const ENABLED_PERSONS = new Set(['avash-chapagain', 'dmario-lewis']);

const dayOf = (ts) => new Date(ts).toLocaleDateString('en-CA'); // YYYY-MM-DD, server local time

// Site of a job link host: job board first, then application system, else "Other sites".
const SITES = [
  [/dice\.com$/, 'Dice'], [/indeed\.com$/, 'Indeed'], [/builtin/, 'Built In'], [/himalayas\.app$/, 'Himalayas'],
  [/jobright\.ai$/, 'JobRight'], [/jobgether\.com$/, 'Jobgether'], [/linkedin\.com$/, 'LinkedIn'],
  [/greenhouse\.io$/, 'Greenhouse'], [/workdayjobs\.com$/, 'Workday'], [/lever\.co$/, 'Lever'], [/ashbyhq\.com$/, 'Ashby'],
  [/icims\.com$/, 'iCIMS'], [/paylocity\.com$/, 'Paylocity'], [/smartrecruiters\.com$/, 'SmartRecruiters'], [/bamboohr\.com$/, 'BambooHR'],
  [/successfactors\.(com|eu)$/, 'SuccessFactors'], [/taleo\.net$/, 'Taleo'], [/jobvite\.com$/, 'Jobvite'], [/adp\.com$/, 'ADP'],
  [/paycomonline\.(net|com)$/, 'Paycom'], [/oraclecloud\.com$/, 'Oracle'], [/ultipro\.com$/, 'UKG'], [/workable\.com$/, 'Workable'],
];
const OTHER_SITE = 'Other sites';
function siteOf(host) { const h = String(host || '').toLowerCase(); const x = SITES.find(([re]) => re.test(h)); return x ? x[1] : OTHER_SITE; }

// A row's result for the day. Everything else (pending, running, paused, done) is still to do.
const OUTCOME = { applied: 'applied', skipped: 'skipped', error: 'error', failed: 'error' };
const COUNT_OF = { applied: 'submitted', skipped: 'skipped', error: 'errors' };
// A row skipped by hand (Mark skipped: already applied, on hold, needs review) keeps the bot status
// "done" or "pending" and carries "Skipped — <reason>" in its error: it is skipped, not still to do.
const statusOf = (r) => { const s = String(r.status || ''); return s !== 'applied' && (r.hand === true || /^skipped\b/i.test(String(r.error || ''))) ? 'skipped' : s; };
// Sheet row + job link: a re-sorted sheet gives new ids (a new baseline), never a false count.
const rowId = (r) => `${Number(r.row) || 0}:${crypto.createHash('sha1').update(String(r.link || `${r.company}|${r.title}`)).digest('base64url').slice(0, 10)}`;
// Row snapshot per bot. v2: hand-skipped rows read as skipped (a new baseline, so rows skipped
// before the change are not booked as today's skips).
const SNAP_KEY = 'rows2:';
const DAY_JOBS_MAX = 400; // jobs listed per profile and day (the counts always cover all of them)

function createBots({ onEvent, store = null, clock = () => Date.now() }) {
  const bots = new Map(); // botId -> { botId, person, label, lastSeen, state, queue: [], results: [] }
  let seq = 1;
  // Bot windows seen before: a closed window still shows the work it did today.
  const known = (store && store.get('bots:known', null)) || {};
  for (const [id, k] of Object.entries(known)) bots.set(id, { botId: id, person: k.person, label: k.label, queue: [], results: [], lastSeen: 0 });

  // ---- Today's work ----
  // The bridge sends the queue rows without times, so each sync is compared with the one before:
  // files newly built and rows that reached applied / skipped / error are booked on the day they
  // were seen. The first sight of a row is only a baseline: earlier work is never counted. A row
  // counts once, with its latest result (an error that was fixed and applied is one submission).
  function ledger(b, person, day) {
    b.days = b.days || {};
    let d = b.days[person] || (store && store.get(`day:${b.botId}:${person}`, null));
    if (!d || d.day !== day) d = { day, rows: {} };
    return (b.days[person] = d);
  }

  function trackDay(b, st) {
    if (!Array.isArray(st.rows)) return;
    const t = clock(); const person = String(st.person || b.person || '');
    if (b.snap === undefined) b.snap = (store && store.get(SNAP_KEY + b.botId, null)) || null;
    const prev = b.snap; const day = ledger(b, person, dayOf(t));
    const queue = Number(st.rowsTotal) || st.rows.length;
    const sameQueue = !!prev && prev.queue === queue; // a queue reload never undoes a result
    const next = {}; let snapChanged = !prev; let dayChanged = false;
    // the bridge's own "files built" flag arrives with a bot update: its first sync only re-bases the builds
    const flag = st.rows.length ? st.rows.some((r) => typeof r.built === 'boolean') : !!(prev && prev.flag);
    const builtBase = !!prev && !prev.flag && flag;
    for (const r of st.rows) {
      const id = rowId(r); const status = statusOf(r); const p = prev && prev.rows[id];
      // files on disk: the bridge's own flag; an older bridge (bot not reloaded yet) → read it off the status
      const built = typeof r.built === 'boolean' ? r.built
        : status === 'pending' ? false : status === 'done' || status === 'applied' ? true : p ? !!p[1] : true;
      next[id] = [status, built ? 1 : 0];
      if (!p) { snapChanged = true; continue; }
      if (p[0] === status && !!p[1] === built) continue;
      snapChanged = true;
      let e = day.rows[id];
      const touch = () => {
        if (!e) e = day.rows[id] = { built: 0, status: '', error: '' };
        Object.assign(e, { row: Number(r.row) || 0, company: String(r.company || '').slice(0, 120), title: String(r.title || '').slice(0, 160),
          source: String(r.source || '').slice(0, 100), link: String(r.link || '').slice(0, 600), ts: t });
        dayChanged = true;
      };
      if (built && !p[1] && !builtBase) { touch(); e.built = t; }
      if (status !== p[0]) {
        const o = OUTCOME[status] || '';
        if (o) { touch(); e.status = o; e.error = o === 'error' ? String(r.error || '').slice(0, 200) : ''; }
        else if (e && e.status && OUTCOME[p[0]] && sameQueue) { e.status = ''; e.error = ''; e.ts = t; dayChanged = true; } // retried or un-marked
      }
      if (e && !e.built && !e.status) { delete day.rows[id]; dayChanged = true; }
    }
    if (prev) {
      const partial = queue > st.rows.length; // a cut list: rows outside it keep their last known state
      for (const id of Object.keys(prev.rows)) if (!(id in next)) { if (partial) next[id] = prev.rows[id]; else snapChanged = true; }
    }
    b.snap = { queue, flag, since: prev ? prev.since : t, rows: next };
    if (prev && prev.flag !== flag) snapChanged = true;
    if (store && snapChanged) store.set(SNAP_KEY + b.botId, b.snap);
    if (store && dayChanged) store.set(`day:${b.botId}:${person}`, day);
  }

  function dayView(b, now) {
    const date = dayOf(now); const st = b.state || {};
    const d = ledger(b, String(b.person || ''), date);
    const jobs = Object.values(d.rows).sort((x, y) => y.ts - x.ts || x.row - y.row);
    const totals = { built: 0, submitted: 0, skipped: 0, errors: 0, todo: 0, ready: 0 };
    const sites = new Map();
    const add = (host, k) => {
      const site = siteOf(host);
      if (!sites.has(site)) sites.set(site, { site, built: 0, submitted: 0, skipped: 0, errors: 0, todo: 0 });
      sites.get(site)[k] += 1; totals[k] += 1;
    };
    for (const j of jobs) { if (j.built) add(j.source, 'built'); if (COUNT_OF[j.status]) add(j.source, COUNT_OF[j.status]); }
    const rows = Array.isArray(st.rows) ? st.rows : [];
    for (const r of rows) {
      if (OUTCOME[statusOf(r)]) continue;
      add(r.source, 'todo');
      if (typeof r.built === 'boolean' ? r.built : r.status === 'done') totals.ready += 1; // files built, not applied yet
    }
    const done = (o) => o.built + o.submitted + o.skipped + o.errors;
    const online = now - (b.lastSeen || 0) < 20e3;
    return { botId: b.botId, person: b.person, label: b.label, online, lastSeen: b.lastSeen || 0, date,
      since: b.snap && dayOf(b.snap.since) === date ? b.snap.since : null, // counting began today (first day only)
      batch: st.batch || null, batchMode: st.batchMode || null, filter: st.filter || null,
      status: online ? String(st.status || '') : '', nowWorking: online ? String(st.nowWorking || '') : '',
      totals, lastActivity: jobs.length ? jobs[0].ts : null, partial: (Number(st.rowsTotal) || 0) > rows.length,
      sites: [...sites.values()].sort((x, y) => (x.site === OTHER_SITE) - (y.site === OTHER_SITE) || done(y) - done(x) || y.todo - x.todo || x.site.localeCompare(y.site)),
      jobs: jobs.slice(0, DAY_JOBS_MAX).map((j) => ({ ...j, site: siteOf(j.source) })) };
  }

  // Every profile with a bot window open now, or with work booked today.
  function today() {
    const now = clock();
    return [...bots.values()].filter((b) => b.person || b.state).map((b) => dayView(b, now))
      .filter((v) => now - v.lastSeen < 10 * 60e3 || v.jobs.length)
      .sort((a, b) => String(a.label).localeCompare(String(b.label)));
  }

  // Resume builds: the bridge reports counters.built (rows with saved files). A rise while the
  // queue length stays the same is a new build; a queue reload (length change) only re-bases.
  function trackBuilds(b, st) {
    const c0 = st && st.counters; if (!c0) return;
    // older bridge (bot not reloaded yet): no counters.built → use done (rows whose files were generated)
    const kind = typeof c0.built === 'number' ? 'built' : 'done';
    const c = { queue: c0.queue, kind, built: kind === 'built' ? c0.built : Number(c0.done) || 0 };
    const t = clock(); const key = 'built:' + b.botId;
    const rec = b.built || (store && store.get(key, null)) || { today: 0, day: dayOf(t), lastBuiltAt: null };
    if (rec.day !== dayOf(t)) { rec.day = dayOf(t); rec.today = 0; }
    const prev = b.builtPrev; b.builtPrev = { built: c.built, queue: c.queue, kind };
    if (prev && prev.kind === kind && prev.queue === c.queue && c.built > prev.built) {
      rec.today += c.built - prev.built; rec.lastBuiltAt = t;
      onEvent({ kind: 'bot', ok: true, summary: `${b.label || 'Bot'}: resume built (${rec.today} today)` });
    }
    b.built = rec; if (store) store.set(key, rec);
  }

  function sync(body) {
    const id = String(body.botId || '').slice(0, 64);
    if (!/^[\w-]{6,64}$/.test(id)) throw new Error('bad botId');
    let b = bots.get(id);
    if (!b) { b = { botId: id, queue: [], results: [], firstSeen: Date.now() }; bots.set(id, b); }
    if (!b.lastSeen) onEvent({ kind: 'bot', summary: `Bot window connected (${body.person || 'unknown person'})` });
    b.lastSeen = clock();
    if (body.state && typeof body.state === 'object') {
      if (Array.isArray(body.state.persons)) body.state.persons = body.state.persons.filter((x) => ENABLED_PERSONS.has(x.id));
      b.state = body.state; b.person = body.state.person || b.person; b.label = body.state.personLabel || b.person;
      trackBuilds(b, body.state); trackDay(b, body.state);
      const k = known[id];
      if (store && b.person && (!k || k.person !== b.person || k.label !== b.label)) { known[id] = { person: b.person, label: b.label }; store.set('bots:known', known); }
    }
    for (const r of Array.isArray(body.results) ? body.results.slice(0, 20) : []) {
      const c = b.results.find((x) => x.id === r.id);
      if (c && c.status === 'sent') {
        c.status = r.ok ? 'done' : 'error'; c.result = String(r.message || '').slice(0, 500); c.doneTs = Date.now();
        onEvent({ kind: 'bot', ok: !!r.ok, summary: `${b.label || 'Bot'}: ${c.label}${c.args && c.args.value != null ? ' → ' + c.args.value : ''} ${r.ok ? 'done' : 'failed'}${c.result ? ' - ' + c.result : ''}` });
      }
    }
    const out = b.queue.splice(0, b.queue.length);
    for (const c of out) c.status = 'sent';
    b.results = b.results.slice(-30);
    return { commands: out.map(({ id: cid, cmd, args }) => ({ id: cid, cmd, args })) };
  }

  function enqueue(botId, cmd, args) {
    const b = bots.get(botId);
    if (!b) throw new Error('bot not connected');
    if (!COMMANDS[cmd]) throw new Error('unknown command');
    if (clock() - (b.lastSeen || 0) > 20e3) throw new Error('bot window is offline (open the bot window in that Chrome profile)');
    args = args && typeof args === 'object' ? args : {};
    if (cmd === 'sheetUrl' && !/^https:[/][/]docs[.]google[.]com[/]spreadsheets[/]d[/][A-Za-z0-9_-]{10,}/.test(String(args.value || ''))) throw new Error('not a Google Sheets link');
    if (cmd === 'captureTab' && !String(args.value || '').trim()) throw new Error('capture tab is empty');
    if (cmd === 'person' && !ENABLED_PERSONS.has(String(args.value || ''))) throw new Error('only Avash or Lewis can be selected');
    if (cmd === 'filter' && NEVER_FILTERS.test(String(args.value || ''))) throw new Error('LinkedIn filter is never used (rule 11)');
    const c = { id: seq++, cmd, args, label: COMMANDS[cmd][0], status: 'queued', ts: Date.now() };
    b.queue.push(c); b.results.push(c);
    onEvent({ kind: 'bot', summary: `You → ${b.label || 'bot'}: ${c.label}${args.value != null ? ' → ' + args.value : ''}${args.row != null ? ' (row ' + args.row + ')' : ''}` });
    return c;
  }

  function list() {
    const now = clock();
    return [...bots.values()]
      .filter((b) => now - (b.lastSeen || 0) < 10 * 60e3)
      .map((b) => ({ botId: b.botId, person: b.person, label: b.label, online: now - b.lastSeen < 20e3, lastSeen: b.lastSeen,
        state: b.state || null, commands: b.results.slice(-10).reverse(),
        built: b.built && b.built.day === dayOf(now) ? b.built : { today: 0, lastBuiltAt: b.built ? b.built.lastBuiltAt : null } }))
      .sort((a, b) => String(a.label).localeCompare(String(b.label)));
  }

  return { sync, enqueue, list, today, COMMANDS };
}

module.exports = { createBots, siteOf };
