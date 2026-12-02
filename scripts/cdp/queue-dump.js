async () => {
  // Read-only dump for the queue review (bot page): queue rows + the applied-company history of the
  // selected person. Call with evaluate_script sourcePath + filePath, then
  // `node scripts/queue-review.mjs <file> [precheck-file]`. Nothing is written.
  const s = await chrome.storage.local.get(["job_queue", "applied_companies"]);
  const person = document.querySelector("#profileSelect")?.value || "";
  const all = s.applied_companies || {};
  const hist = { ...(all._ || {}), ...(all[person] || {}) };
  return {
    person,
    rows: (s.job_queue || []).map(j => ({
      row: j.csvRow, status: j.status, applied: !!j.applied, hand: !!j.skippedByHand,
      err: String(j.error || "").slice(0, 80), company: j.company || "", title: String(j.title || "").slice(0, 90),
      link: j.jdLink || "", location: String(j.location || "").slice(0, 40), workMode: j.workMode || "",
      jobDir: j.jobDir ? 1 : 0,
    })),
    history: Object.entries(hist).map(([k, e]) => ({ k, name: e.name || "", src: e.src || "", link: e.link || "", at: e.at || "" })),
  };
}
