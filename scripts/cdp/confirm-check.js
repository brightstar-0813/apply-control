async () => { // re-reads for up to ~4 s: Workday's "Application Submitted" dialog loads late (2026-11-29)
  const re = /.{0,80}(thank you|thanks for applying|application (was |has been )?(received|submitted|sent)|we.ve received your application|we have received|successfully submitted).{0,80}/i;
  let m = null;
  for (let i = 0; i < 9 && !m; i++) { if (i) await new Promise((r) => setTimeout(r, 500)); m = document.body.innerText.match(re); }
  return { url: location.href.slice(0, 150), confirmed: !!m, text: m?.[0] }; }
