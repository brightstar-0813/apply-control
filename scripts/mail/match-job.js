#!/usr/bin/env node
'use strict';
// Finds the bot's output folder for a job a mail is about, so a reply can attach the exact resume that
// was sent and read the JD. Folders: Downloads\<job folder>\{row}_{M-D}_{Company}-{Title}\ with jd.txt
// ("Job Title: ...\nCompany: ...\nJD Link: ..."), *_Resume.pdf, *_Cover Letter.pdf. Row numbers repeat
// across dates, so the match is on company (+ title), newest first.
//   node scripts/mail/match-job.js <person> --company "Acme Inc" [--title "Salesforce Developer"] [--domain acme.com]
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib');

const SUFFIX = new Set(['inc', 'llc', 'ltd', 'corp', 'corporation', 'co', 'company', 'lp', 'llp', 'plc', 'gmbh', 'the', 'incorporated', 'limited']);

const tokens = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean);
const companyTokens = (s) => { const t = tokens(s).filter((x) => !SUFFIX.has(x)); return t.length ? t : tokens(s); };

function companyScore(want, have, domain) {
  const a = companyTokens(want), b = companyTokens(have);
  if (!b.length) return 0;
  let score = 0;
  if (a.length) {
    const sa = a.join(' '), sb = b.join(' ');
    if (sa === sb) score = 1;
    else if (` ${sb} `.includes(` ${sa} `) || ` ${sa} `.includes(` ${sb} `)) score = 0.8;
    else {
      const inter = a.filter((x) => b.includes(x)).length;
      const j = inter / new Set([...a, ...b]).size;
      if (j >= 0.5) score = j * 0.8;
    }
  }
  if (domain) {
    const label = String(domain).toLowerCase().replace(/^.*@/, '').split('.').slice(-2, -1)[0] || '';
    if (label.length >= 3 && (b.join('') === label || b[0] === label)) score = Math.max(score, 0.7);
  }
  return score;
}

function titleScore(want, have) {
  const a = tokens(want), b = tokens(have);
  if (!a.length || !b.length) return 0;
  return a.filter((x) => b.includes(x)).length / a.length;
}

function readJob(dir, name) {
  const m = name.match(/^(\d+)_(\d{1,2})-(\d{1,2})_(.+)$/);
  if (!m) return null;
  const full = path.join(dir, name);
  let st;
  try { st = fs.statSync(full); } catch { return null; }
  if (!st.isDirectory()) return null;
  const job = { folder: full, row: +m[1], company: '', title: '', link: '' };
  const year = st.mtime.getFullYear();
  job.date = `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  try {
    const fd = fs.openSync(path.join(full, 'jd.txt'), 'r');
    const buf = Buffer.alloc(900);
    const n = fs.readSync(fd, buf, 0, 900, 0);
    fs.closeSync(fd);
    const head = buf.toString('utf8', 0, n).split(/\r?\n---/)[0];
    job.title = (head.match(/^Job Title:\s*(.+)$/m) || [])[1] || '';
    job.company = (head.match(/^Company:\s*(.+)$/m) || [])[1] || '';
    job.link = (head.match(/^JD Link:\s*(\S+)/m) || [])[1] || '';
    job.jd = path.join(full, 'jd.txt');
  } catch { /* no jd.txt: fall back to the folder name */ }
  if (!job.company) { const i = m[4].indexOf('-'); job.company = i > 0 ? m[4].slice(0, i) : m[4]; job.title = job.title || (i > 0 ? m[4].slice(i + 1) : ''); }
  job.company = job.company.trim(); job.title = job.title.trim();
  try {
    const files = fs.readdirSync(full);
    const pick = (re) => { const f = files.find((x) => re.test(x)); return f ? path.join(full, f) : undefined; };
    job.resume = pick(/_Resume\.pdf$/i);
    job.cover = pick(/_Cover Letter\.pdf$/i);
  } catch { /* unreadable folder */ }
  return job;
}

// Looks in every job folder of the person (L.jobDirs: the profile's "Job folders" row, else the sheet tabs).
function matchJobs(p, { company, title, domain }, limit = 3) {
  const out = [];
  for (const dir of L.jobDirs(p)) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const job = readJob(dir, name);
      if (!job) continue;
      const c = companyScore(company, job.company, domain);
      if (c < 0.5) continue;
      out.push({ ...job, score: Math.round((c + (title ? 0.5 * titleScore(title, job.title) : 0)) * 100) / 100 });
    }
  }
  out.sort((x, y) => y.score - x.score || (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
  return out.slice(0, limit);
}

if (require.main === module) {
  const a = L.parseArgs(process.argv.slice(2));
  try {
    const p = L.person(a._[0]);
    const company = a.company === true ? '' : a.company, domain = a.domain === true ? '' : a.domain;
    if (!company && !domain) throw new Error('give --company (and --title / --domain if known)');
    const hits = matchJobs(p, { company, title: a.title === true ? '' : a.title, domain });
    process.stdout.write(JSON.stringify({ matches: hits, note: hits.length ? undefined : 'no job folder for this company: treat the mail as outreach, or ask' }, null, 1) + '\n');
  } catch (e) {
    process.stdout.write('error: ' + e.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { matchJobs, companyScore, titleScore };
