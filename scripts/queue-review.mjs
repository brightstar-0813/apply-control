// Queue review from a scripts/cdp/queue-dump.js file (read-only):
//   node scripts/queue-review.mjs <dump-file> [precheck-file]
// <precheck-file> = the `precheck_queue` dry-run answer saved with evaluate_script filePath.
// One line per open row = pending, or built and not applied yet (row|company|title|host|location|mode) with tags:
//   P=<code>      the bot's pre-check will skip it at Start
//   SAME-JOB(..)  its link is in the applied-company history: the job itself was applied before
//   CO-APPLIED(..) the company is in the history under another link
//   DUP[rows]     several pending rows at one company
//   L=<date>:..   a run-log line of this person names the company (applied / skipped / on hold ...);
//                 "(+<dates>)" = older logs that name it too
//   BUILT         files are built, not applied yet (build-then-apply: the dry run only covers pending rows)
// then the rows the pre-check does not cover. Company keys and link normalization come from the bot repo.
import fs from 'fs';
import path from 'path';
import { pathToFileURL, fileURLToPath } from 'url';

const [dumpFile, precheckFile] = process.argv.slice(2);
if (!dumpFile) { console.log('usage: node scripts/queue-review.mjs <dump-file> [precheck-file]'); process.exit(1); }
// evaluate_script filePath output wraps the JSON in a few text lines
const load = f => { const t = fs.readFileSync(f, 'utf8'); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); };
const BOT = process.env.BIDBOT_DIR || 'C:/first-step-of-income/bid-bot';
const imp = async f => { try { return await import(pathToFileURL(path.join(BOT, f)).href); } catch { return {}; } };
const words = s => String(s || '').toLowerCase().replace(/&/g, ' and ')
  .replace(/\b(inc|llc|ltd|corp|corporation|co|company|group|technologies|technology|solutions|services|consulting|the)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const companyKey = (await imp('job-dedupe.js')).companyHistoryKey || (s => words(s).replace(/ /g, ''));
const sheetNorm = (await imp('sheets.js')).normalizeJobLink;
const normLink = u => String((sheetNorm ? sheetNorm(u) : u) || '').trim().toLowerCase().replace(/#.*$/, '').replace(/\/+$/, '');
const host = l => { try { return new URL(l).hostname.replace(/^www\./, ''); } catch { return '?'; } };
const count = (arr, f) => arr.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
const fmt = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(' ');
const day = at => { const t = new Date(at); return at && !isNaN(t) ? t.toISOString().slice(0, 10) : ''; };

const d = load(dumpFile);
const pc = precheckFile ? load(precheckFile) : null;
const flagged = new Map(((pc && pc.skipped) || []).map(s => [Number(s.csvRow), s.code || '?']));
const built = r => r.status === 'done' && !r.applied && !r.hand;
const pend = d.rows.filter(r => r.status === 'pending' || built(r));
// history keys three ways: as stored (older bots keep spaces), without spaces, and re-keyed from the name
// with the loaded bot's companyHistoryKey — so a lookup works whichever bot build wrote the history
const byKey = new Map(d.history.flatMap(e => [[e.k, e], [String(e.k || '').replace(/ /g, ''), e], [companyKey(e.name), e]]).filter(([k]) => k));
const byLink = new Map(d.history.filter(e => e.link).map(e => [normLink(e.link), e]));
const dup = {};
for (const r of pend) { const k = words(r.company) && (companyKey(r.company) || words(r.company)); if (k) (dup[k] = dup[k] || []).push(r.row); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runs = path.join(root, 'runs');
const logs = !d.person || !fs.existsSync(runs) ? [] : fs.readdirSync(runs).filter(f => f.endsWith(`${d.person}.md`)).sort().reverse()
  .map(f => ({ f, lines: fs.readFileSync(path.join(runs, f), 'utf8').split(/\r?\n/).filter(x => /appl|skip|hold|captcha|closed|submitted/i.test(x)).map(x => ({ x, w: ` ${words(x)} ` })) }));
const logHit = company => {
  const w = words(company);
  if (w.length < 4) return '';
  const hits = logs.map(l => ({ l, o: l.lines.find(o => o.w.includes(` ${w} `)) })).filter(h => h.o);
  if (!hits.length) return '';
  // newest log first; the current session's own log can be that one, so name the older logs too
  const [h, ...older] = hits;
  return ` L=${h.l.f.slice(5, 10)}:${h.o.x.trim().slice(0, 100)}` + (older.length ? ` (+${older.map(m => m.l.f.slice(5, 10)).join(',')})` : '');
};

console.log(`person ${d.person} · queue ${d.rows.length} · ${fmt(count(d.rows, r => r.status + (r.applied ? '+applied' : '') + (r.hand ? '+hand' : '')))} · history ${d.history.length} companies · logs ${logs.length}`);
console.log(`open ${pend.length} (pending ${pend.filter(r => !built(r)).length} + built ${pend.filter(built).length}) by host: ${fmt(count(pend, r => host(r.link)))}`);
if (pc) console.log(`pre-check will skip ${flagged.size}: ${fmt(count([...flagged.values()], c => c))}`);
console.log('--- open rows');
const same = [], other = [];
for (const r of pend) {
  const p = flagged.get(Number(r.row)) || '';
  const k = companyKey(r.company);
  const eLink = byLink.get(normLink(r.link));
  const eCo = !eLink && k ? byKey.get(k) : null;
  if (eLink) same.push({ r, p }); else if (eCo) other.push({ r, p });
  const g = dup[words(r.company) && (k || words(r.company))] || [];
  console.log([r.row, r.company.slice(0, 34), r.title.slice(0, 56), host(r.link), r.location.slice(0, 26), r.workMode].join('|')
    + (p ? ` P=${p}` : '')
    + (eLink ? ` SAME-JOB(${eLink.name.slice(0, 30)}, ${eLink.src} ${day(eLink.at)})` : '')
    + (eCo ? ` CO-APPLIED(${eCo.name.slice(0, 30)} ${day(eCo.at)})` : '')
    + (g.length > 1 ? ` DUP[${g.join(',')}]` : '')
    + (built(r) ? ' BUILT' : r.jobDir ? ' DIR' : '')
    + (p || eLink || eCo ? '' : logHit(r.company)));
}
const rows = a => a.map(x => '#' + x.r.row).join(' ') || 'none';
console.log('--- summary');
console.log(`same job applied before (link in history): ${same.length} · NOT flagged by the pre-check → Mark skipped: ${rows(same.filter(x => !x.p))}`);
console.log(`company in history, other link: ${other.length} · NOT flagged: ${rows(other.filter(x => !x.p))}`);
console.log(`same-company open groups: ${Object.values(dup).filter(v => v.length > 1).map(v => '[' + v.join(',') + ']').join(' ') || 'none'}`);
