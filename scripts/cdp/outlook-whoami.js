// Which mailbox is signed in on this Outlook tab? -> { mailbox, name } or { error }.
// Run it first in every mail run: scripts/mail/guard.js lets a run click, type and read only in pages
// where this script returned the person's own mailbox (profiles/<id>.md, row "Mailbox").
// The address comes from Outlook's own sign-in data for this tab (names of sessionStorage keys, written
// when the page starts), never from mail text, which a sender controls. No token value is read.
// A fresh window writes those keys a few seconds after the title shows: the script waits up to 20 s for them.
async () => {
  const HOSTS = ['outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft'];
  if (!HOSTS.includes(location.hostname)) return { error: 'not an Outlook page', host: location.hostname };
  if (!location.pathname.startsWith('/mail')) return { error: 'not the mail view', path: location.pathname.slice(0, 40) };

  // e.g. "LokiAuthToken<account>-<tenant id>-<address>": the address is what follows the last "-" before "@"
  const ADDRESS = /-([a-z0-9._%+]+@[a-z0-9.-]+\.[a-z]{2,})$/i;
  const read = () => {
    const out = new Set();
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i) || '';
      if (!/^(EXP)?LokiAuthToken/.test(key)) continue;
      const m = key.match(ADDRESS);
      if (m) out.add(m[1].toLowerCase());
    }
    return out;
  };
  let found = read();
  for (let waited = 0; !found.size && waited < 20000; waited += 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    found = read();
  }
  if (found.size > 1) return { error: 'more than one signed-in mailbox on this tab', count: found.size };
  if (!found.size) return { error: 'signed-in mailbox not readable (page still loading, or a sign-in page)', title: document.title.slice(0, 60) };
  const mailbox = [...found][0];

  // Second source, shared by all Outlook tabs of this Chrome profile: the mailbox Outlook last started with.
  let last = '';
  try { last = String(JSON.parse(localStorage.getItem('olk-BootDiagnostics') || '{}').upn || '').toLowerCase(); } catch { /* unreadable: ignore */ }
  if (last && last !== mailbox) return { error: 'sign-in data disagrees: this tab and the last Outlook start name different mailboxes' };

  const name = (document.title.match(/ - ([^-]+) - Outlook$/) || [])[1] || '';
  return { mailbox, name: name.trim() };
}
