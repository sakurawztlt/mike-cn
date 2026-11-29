import type { DatabaseSync } from "node:sqlite";

const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
export function caseWords(text: string): string[] {
  return Array.from(segmenter.segment(text.normalize("NFKC").toLowerCase()))
    .filter((part) => part.isWordLike && part.segment.length > 1)
    .map((part) => part.segment);
}

export type CaseSection = { heading: string; text: string };
type IndexedCase = {
  id: string;
  title: string;
  url: string;
  date: string | null;
  sections: string;
};

export function hasCaseIndex(db: DatabaseSync): boolean {
  return !!db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE name='guiding_case_text' AND type='table'",
    )
    .get();
}

export function cachedCaseText(
  db: DatabaseSync,
  id: string,
  url: string,
): string | undefined {
  if (!hasCaseIndex(db)) return undefined;
  return db
    .prepare(
      "SELECT body FROM guiding_case_text WHERE case_id=? AND source_url=?",
    )
    .get(id, url)?.body as string | undefined;
}

export function searchCasePassages(db: DatabaseSync, query: string) {
  if (!hasCaseIndex(db)) return [];
  const words = [...new Set(caseWords(query))].slice(0, 32);
  if (!words.length) return [];
  const expr = words.map((w) => `"${w.replaceAll('"', '""')}"`).join(" OR ");
  const rows = db
    .prepare(
      `SELECT c.id,c.title,c.date,c.url,t.sections FROM guiding_case_search
    JOIN guiding_case_text t ON t.rowid=guiding_case_search.rowid JOIN cases c ON c.id=t.case_id AND c.url=t.source_url
    WHERE guiding_case_search MATCH ? ORDER BY bm25(guiding_case_search,4,12,2,0.7), c.id LIMIT 40`,
    )
    .all(expr) as unknown as IndexedCase[];
  const compact = query.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, " ");
  const grams = new Set(
    Array.from({ length: Math.max(0, compact.length - 2) }, (_, i) =>
      compact.slice(i, i + 3),
    ).filter((g) => !g.includes(" ")),
  );
  return rows
    .map((row, rank) => {
      const sections: CaseSection[] = JSON.parse(row.sections);
      let best = { section: "", excerpt: "", score: -1 };
      for (const part of sections) {
        for (const paragraph of part.text.split("\n").filter(Boolean)) {
          const matches = words.filter((w) => paragraph.includes(w));
          if (!matches.length) continue;
          const score =
            matches.length +
            (part.heading === "裁判要点" ? 2 : 0) +
            (paragraph.includes(query) ? words.length + 3 : 0);
          if (score <= best.score) continue;
          const at = Math.max(
            0,
            (paragraph.includes(query)
              ? paragraph.indexOf(query)
              : Math.min(...matches.map((w) => paragraph.indexOf(w)))) - 30,
          );
          best = {
            section: part.heading,
            excerpt: paragraph.slice(at, at + 180),
            score,
          };
        }
      }
      const holding = sections
        .filter((s) => s.heading === "裁判要点" || s.heading === "执行实施要点")
        .map((s) => s.text)
        .join("\n");
      const phraseHits = [...grams].filter((g) => holding.includes(g)).length;
      const relevance =
        2 / (rank + 1) + phraseHits + (holding.includes(query) ? 20 : 0);
      return {
        item: { id: row.id, title: row.title, date: row.date, url: row.url },
        section: best.section,
        excerpt: best.excerpt,
        relevance,
      };
    })
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, 12);
}
