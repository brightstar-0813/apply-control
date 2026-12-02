// Find a queue row's button uid in a saved bot-window snapshot (take_snapshot filePath):
//   node scripts/snap-row.mjs <snapshot-file> <row> [<row> ...] [--btn="Mark skipped"]
// Prints per row: row|title|company|status|uid of the button (or the buttons the row has).
// A row starts at a pure-number text followed by title, company and an upper-case status word, so an
// ATS score ("82", then "Good") is never taken for a row number. Read-only; click the uid with the
// click tool, then take a new snapshot (the list re-renders and the row uids change).
import fs from 'fs';

const args = process.argv.slice(2);
const btn = (args.find(a => a.startsWith('--btn=')) || '--btn=Mark skipped').slice(6);
const [file, ...rows] = args.filter(a => !a.startsWith('--'));
if (!file || !rows.length) { console.log('usage: node scripts/snap-row.mjs <snapshot-file> <row> [<row> ...] [--btn="Mark skipped"]'); process.exit(1); }

const items = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(line => {
  const m = /uid=(\S+) (?:([a-z]+) )?"([^"]*)"/.exec(line);
  return m ? { uid: m[1], role: m[2] || '', text: m[3] } : null;
}).filter(Boolean);
const plain = i => items[i] && !items[i].role;
const rowStart = i => plain(i) && /^\d+$/.test(items[i].text) && plain(i + 1) && plain(i + 2) && plain(i + 3) && /^[A-Z][A-Z +-]+$/.test(items[i + 3].text);

for (const row of rows) {
  const at = items.findIndex((it, i) => it.text === String(row) && rowStart(i));
  if (at < 0) { console.log(`${row}|not found in the snapshot`); continue; }
  let end = at + 1;
  while (end < items.length && !rowStart(end)) end++;
  const buttons = items.slice(at, end).filter(it => it.role === 'button');
  const hit = buttons.find(b => b.text === btn);
  console.log([row, items[at + 1].text.slice(0, 60), items[at + 2].text, items[at + 3].text, hit ? hit.uid : `no "${btn}" button; has: ${buttons.map(b => b.text).join(', ')}`].join('|'));
}
