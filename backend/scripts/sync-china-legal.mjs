import { createHash } from "node:crypto";
import { chmod, copyFile, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fetchCaseCatalogue, fetchRecentRegulations, fetchRegulation, numberedCaseCoverage } from "./china-legal-publications.mjs";

import { fetchNpcCatalogue, syncNpcLaws } from "./china-npc-publications.mjs";
import { syncCaseBodies } from "./china-guiding-case-index.mjs";

const output = resolve(process.argv[2] || process.env.MIKE_CN_LEGAL_DB || join(homedir(), ".local/share/mike-cn/legal.sqlite"));
const original = await stat(output);
const stage = await mkdtemp(join(dirname(output), ".mike-cn-sync-"));
const nextPath = join(stage, "legal.sqlite");
const checkedAt = new Date().toISOString();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
  .format(new Date(checkedAt));

function saveRegulations(db, updates) {
  const findWork = db.prepare("SELECT work_id FROM laws WHERE title = ? ORDER BY effective_at DESC LIMIT 1");
  const insertLaw = db.prepare("INSERT OR IGNORE INTO laws VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const insertName = db.prepare("INSERT OR IGNORE INTO law_names VALUES (?, ?)");
  const insertArticle = db.prepare("INSERT INTO articles VALUES (?, ?, ?, ?, ?)");
  const retireSuperseded = db.prepare(
    "UPDATE laws SET status='amended' WHERE work_id=? AND id<>? AND status='current' AND effective_at IS NOT NULL AND effective_at<?",
  );
  const checkSource = db.prepare("UPDATE laws SET source_checked_at=?, status=? WHERE id=? AND status IN ('current','pending_effective','unknown')");
  let added = 0;
  for (const { entry, articles } of updates.sort((first, second) => first.entry.published.localeCompare(second.entry.published))) {
    const hash = createHash("sha256").update(articles.map((article) => article.text).join("\n\n")).digest("hex");
    const id = "moj:" + entry.key + ":" + hash.slice(0, 16);
    const work = findWork.get(entry.title)?.work_id ?? "moj-work:" + entry.key;
    const status = entry.effective ? entry.effective <= today ? "current" : "pending_effective" : "unknown";
    const notice = articles.flatMap((item) => item.text.match(/国务院令第\s*\d+\s*号/u) ?? [])[0] ?? null;
    if (insertLaw.run(id, work, entry.title, "admin_regulation", "国务院", notice, entry.published,
      entry.effective, null, status, entry.url, checkedAt, hash).changes) {
      insertName.run(entry.title.normalize("NFKC"), id);
      articles.forEach((article, index) => insertArticle.run(id, article.number, article.label, article.text, index));
      added++;
    } else {
      checkSource.run(checkedAt, status, id);
    }
    if (status === "current") retireSuperseded.run(work, id, entry.effective);
  }
  // The catalogue may publish a future effective date. Crossing it does not
  // require overwriting or re-fetching the same version's verbatim text.
  db.prepare("UPDATE laws SET status='current' WHERE id LIKE 'moj:%' AND status='pending_effective' AND effective_at<=?").run(today);
  db.exec("UPDATE laws AS old SET status='amended' WHERE old.status='current' AND EXISTS (" +
    "SELECT 1 FROM laws newer WHERE newer.work_id=old.work_id AND newer.id LIKE 'moj:%' AND newer.status='current' " +
    "AND newer.effective_at>old.effective_at)");
  return added;
}

try {
  await copyFile(output, nextPath);
  await chmod(nextPath, 0o600);
  const db = new DatabaseSync(nextPath);
  db.exec("PRAGMA temp_store=MEMORY");
  try {
    const info = db.prepare("SELECT value FROM library_info WHERE key = ?");
    const since = info.get("moj_latest_published")?.value ?? info.get("law_snapshot")?.value;
    if (!since || !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("The existing library has no valid law snapshot date");
    const saveInfo = db.prepare("INSERT INTO library_info VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    const reports = {};
    async function syncSource(name, update) {
      db.exec("SAVEPOINT publication");
      try {
        const report = await update();
        db.exec("RELEASE publication");
        reports[name] = report;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK TO publication; RELEASE publication");
        reports[name] = {error: error.message.slice(0,180)};
      }
    }
    await syncSource("nationalLaws", async () => {
      const summary = await syncNpcLaws(db, await fetchNpcCatalogue(), info.get("law_snapshot").value, checkedAt);
      saveInfo.run("npc_checked_at", checkedAt);
      saveInfo.run("npc_pending", String(summary.failures.length));
      return summary;
    });
    await syncSource("administrativeRegulations", async () => {
      const recent = await fetchRecentRegulations(since);
      const updates = [];
      for (const entry of recent) updates.push({entry, articles: await fetchRegulation(entry)});
      const added = saveRegulations(db, updates);
      saveInfo.run("moj_latest_published", recent[0]?.published ?? since);
      saveInfo.run("moj_checked_at", checkedAt);
      return {added, checked:recent.length};
    });
    await syncSource("guidingCases", async () => {
      const cases = await fetchCaseCatalogue();
      const saveCase = db.prepare("INSERT INTO cases VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,date=excluded.date,url=excluded.url");
      for (const item of cases) saveCase.run(item.id,item.title,item.date,item.url);
      const coverage = numberedCaseCoverage(cases);
      const bodies = await syncCaseBodies(db, cases, checkedAt);
      saveInfo.run("case_checked_at", checkedAt);
      saveInfo.run("case_numbered_coverage", JSON.stringify(coverage));
      saveInfo.run("case_bodies_indexed", String(bodies.indexed));
      saveInfo.run("case_bodies_total", String(bodies.total));
      return {...coverage,...bodies};
    });
    if (Object.values(reports).every(report=>report.error)) throw Error('No source completed: '+JSON.stringify(reports));
    if (reports.nationalLaws.added || reports.administrativeRegulations.added) db.exec("INSERT INTO article_search(article_search) VALUES('rebuild')");
    if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("The updated SQLite snapshot failed its integrity check");
    console.log(JSON.stringify({checkedAt,...reports}));
    if(Object.values(reports).some(report=>report.error||report.failures?.length))process.exitCode=1;
  } finally {
    db.close();
  }
  const current = await stat(output);
  if (current.ino !== original.ino || current.mtimeMs !== original.mtimeMs) {
    throw new Error("The library changed while this update was preparing; retry against the new file");
  }
  await chmod(nextPath, original.mode & 0o777);
  await rename(nextPath, output);
} finally {
  await rm(stage, { force: true, recursive: true });
}
