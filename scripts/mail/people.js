#!/usr/bin/env node
'use strict';
// Who can a mail run work for? Reads profiles/index.md (who is enabled - CLAUDE.md rule 1) and each
// enabled person's profiles/<id>.md ("## Mail replies"). Prints no mailbox address and changes nothing.
//   node scripts/mail/people.js          one line per person
//   node scripts/mail/people.js --json   { people, off, problems }
const L = require('./lib');

function report() {
  const r = L.registry();
  return {
    people: L.mailPeople(),
    off: r.off.map((x) => ({ name: x.name, chromeDir: x.chromeDir, ids: x.ids })),
    problems: r.problems.map((x) => ({ name: x.name, chromeDir: x.chromeDir, why: x.why })),
  };
}

function lines(rep) {
  const out = [];
  for (const p of rep.people) out.push(`${p.key} | ${p.id} | ${p.chromeDir} | ${p.ready ? 'ready' : 'NOT ready: ' + p.why}`);
  if (!rep.people.length) out.push('nobody is enabled in profiles/index.md');
  for (const p of rep.problems) out.push(`problem | ${p.name || '?'} | ${p.chromeDir || '?'} | ${p.why}`);
  if (rep.off.length) out.push(`not enabled (the user decides): ${rep.off.map((x) => `${x.name} (${x.chromeDir})`).join(', ')}`);
  return out;
}

if (require.main === module) {
  try {
    const rep = report();
    process.stdout.write((process.argv.includes('--json') ? JSON.stringify(rep, null, 1) : lines(rep).join('\n')) + '\n');
  } catch (e) {
    process.stdout.write('error: ' + e.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { report, lines };
