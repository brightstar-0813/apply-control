// Read-only, bot page: fetch every PENDING Jobgether offer and count country words, so
// non-US rows (Portugal / Europe / LATAM / India remote) are removed before a build.
// Returns `row|company|top-4 country:count`. One call for the whole queue (2026-11-29).
async () => {
  const q = (await chrome.storage.local.get("job_queue")).job_queue
    .filter((j) => j.status === "pending" && /jobgether\.com/.test(j.jdLink || ""));
  const keys = ["United States", "USA", "U.S.", "Portugal", "Spain", "Brazil", "Mexico", "Argentina",
    "Colombia", "India", "LATAM", "Latin America", "Europe", "Canada", "United Kingdom", "Philippines", "Poland"];
  const out = [];
  for (const j of q) {
    try {
      const t = (await (await fetch(j.jdLink)).text())
        .replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const h = keys.map((k) => [k, t.split(k).length - 1]).filter((x) => x[1] > 0)
        .sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0] + ":" + x[1]).join(" ");
      out.push(`${j.csvRow}|${j.company}|${h}`);
    } catch (e) { out.push(`${j.csvRow}|${j.company}|ERR`); }
  }
  return out;
}
