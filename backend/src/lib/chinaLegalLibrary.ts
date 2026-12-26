import type { ChinaLegalSearchResult } from "@mike/contracts";
import { searchCasePassages } from "./chinaCaseIndex";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const CHINA_LEGAL_ID_PREFIX = "cn-legal:";

type LawVersion = {
  id: string;
  work_id: string;
  title: string;
  level: string | null;
  issuing_body: string | null;
  document_number: string | null;
  released_at: string | null;
  effective_at: string | null;
  repealed_at: string | null;
  status: string;
  source_url: string;
  source_checked_at: string | null;
  next_effective_at: string | null;
};

type CasePublication = { id: string; title: string; date: string | null; url: string };
type Article = { number: string; number_display: string; text: string };

const LAW_RECORD = `l.*, (
  SELECT min(v.effective_at) FROM laws v
  WHERE v.work_id = l.work_id AND v.effective_at > l.effective_at AND v.status <> 'unknown'
) AS next_effective_at`;

const STATUS_LABELS: Record<string, string> = {
  current: "快照标为现行",
  amended: "历史修订版本",
  repealed: "已废止版本",
  pending_effective: "快照标为尚未施行",
  unknown: "效力待核验",
  corrected: "官方文本已校订，保留旧稿供复核",
};

let opened: { path: string; version: string; db: DatabaseSync } | undefined;

/** The importer swaps a complete read-only snapshot; each request sees one version. */
export function getChinaLegalLibrary(): DatabaseSync | undefined {
  const path = process.env.MIKE_CN_LEGAL_DB || join(homedir(), ".local/share/mike-cn/legal.sqlite");
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return undefined;
  const version = [stat.dev, stat.ino, stat.mtimeMs].join(":");
  if (opened?.path === path && opened.version === version) return opened.db;
  const { DatabaseSync: OpenDatabase } = require("node:sqlite") as typeof import("node:sqlite");
  const db = new OpenDatabase(path, { readOnly: true });
  db.exec("PRAGMA trusted_schema = OFF");
  opened?.db.close();
  opened = { path, version, db };
  return db;
}

function libraryValue(db: DatabaseSync, key: string): string | null {
  return (db.prepare("SELECT value FROM library_info WHERE key = ?").get(key)?.value as string | undefined) ?? null;
}

export function chinaLegalCoverage(db: DatabaseSync) {
  return { law_snapshot: libraryValue(db, "law_snapshot"), moj_checked_at: libraryValue(db, "moj_checked_at"),
    case_checked_at: libraryValue(db, "case_checked_at"), npc_checked_at: libraryValue(db, "npc_checked_at"),
    npc_pending: Number(libraryValue(db, "npc_pending") ?? 0),
    case_bodies_indexed: Number(libraryValue(db, "case_bodies_indexed") ?? 0), case_bodies_total: Number(libraryValue(db, "case_bodies_total") ?? 0) };
}

function versionEnd(law: LawVersion) {
  const dates = [law.repealed_at, law.next_effective_at].filter((value): value is string => !!value);
  return dates.sort()[0] ?? null;
}

function timeStatus(law: LawVersion, asOf: string, snapshot: string | null, npcChecked?: string | null) {
  if (law.effective_at && law.effective_at > asOf) return "当日尚未施行";
  const end = versionEnd(law);
  if (end && end <= asOf) return "当日已废止或已有后续版本施行";
  if (!law.effective_at || law.status === "corrected" || law.status === "unknown" || law.status === "pending_effective" ||
      (law.status === "repealed" && !law.repealed_at) || (law.status === "amended" && !end)) {
    return "当日效力待核验";
  }
  const editionChecked = (law.id.startsWith("moj:") || law.id.startsWith("npc:") || (!!npcChecked && npcChecked === law.source_checked_at)) ? law.source_checked_at?.slice(0, 10) : snapshot;
  if (!editionChecked || asOf > editionChecked) return "目标日期超出已核验范围，须核对该日效力";
  return "当日版本候选，仍须核对过渡规定";
}

/** The NPC public reader needs both the edition ID and the law title to load its document. */
function npcDetailUrl(value: string): URL | undefined {
  if (!value.startsWith("https://flk.npc.gov.cn/detail?")) return undefined;
  const url = new URL(value);
  return url.searchParams.get("id") ? url : undefined;
}

type LawLink = Pick<LawVersion, "id" | "title" | "effective_at" | "source_url">;

// The snapshot's consolidated 2024 Criminal Law and its 2021 edition share an NPC link.
// The State Taxation Administration publishes the complete text incorporating Amendment XII.
const criminalLaw2024 = {
  id: "flk-criminal-law-1997",
  inheritedUrl: "https://flk.npc.gov.cn/detail?id=ff808181796a636a0179822a19640c92",
  url: "https://fgk.chinatax.gov.cn/zcfgk/c100009/c5212248/content.html",
};

function lawSourceUrl(law: LawLink): string {
  if (law.id === criminalLaw2024.id && law.effective_at === "2024-03-01" && law.source_url === criminalLaw2024.inheritedUrl) {
    return criminalLaw2024.url;
  }
  const url = npcDetailUrl(law.source_url);
  if (!url || url.searchParams.get("title")) return law.source_url;
  // Use the same public URL form as the NPC directory's own links.
  url.search = new URLSearchParams([["title", law.title], ...url.searchParams]).toString();
  return url.href;
}

export function relatedNpcDecisions(db: DatabaseSync, law: LawVersion, asOf?: string) {
  if (law.level === "修改、废止的决定" || !db.prepare("SELECT 1 FROM sqlite_master WHERE name='npc_decision_mentions' AND type='table'").get()) return {};
  const rows = db.prepare(`SELECT d.* FROM npc_decision_mentions m JOIN laws d ON d.id=m.decision_id
    WHERE m.law_title=? AND d.released_at>? AND d.released_at<=? ORDER BY d.released_at DESC,d.id`).all(law.title.normalize("NFKC"),law.released_at??law.effective_at??"",asOf??"9999-12-31") as unknown as LawVersion[];
  return rows.length ? { related_decisions: rows.map(row=>({source_id:`${CHINA_LEGAL_ID_PREFIX}law:${row.id}`,title:row.title,url:lawSourceUrl(row),effective_at:row.effective_at})) } : {};
}

export function chinaLawCitation(law: LawVersion, asOf?: string, snapshot?: string | null, npcChecked?: string | null) {
  return {
    source_id: `${CHINA_LEGAL_ID_PREFIX}law:${law.id}`,
    kind: "legislation" as const,
    title: law.title,
    url: lawSourceUrl(law),
    level: law.level,
    issuing_body: law.issuing_body,
    document_number: law.document_number,
    released_at: law.released_at,
    effective_at: law.effective_at,
    repealed_at: law.repealed_at,
    next_version_effective_at: law.next_effective_at,
    snapshot_status: (law.id.startsWith("npc:") || (!!npcChecked && npcChecked===law.source_checked_at))
      ? ({current:"人大目录标为有效",pending_effective:"人大目录标为尚未施行",amended:"人大目录标为已修改",repealed:"人大目录标为已废止"} as Record<string,string>)[law.status] ?? STATUS_LABELS[law.status] ?? STATUS_LABELS.unknown
      : STATUS_LABELS[law.status] ?? STATUS_LABELS.unknown,
    ...(asOf && { as_of: asOf, as_of_status: timeStatus(law, asOf, snapshot ?? null, npcChecked) }),
  };
}

const noLongerGuiding = [
  { numbers: [9, 20], effective_at: "2021-01-01", notice_url: "https://www.court.gov.cn/fabu/xiangqing/282441.html" },
  { numbers: [123, 136, 139, 204], effective_at: "2026-08-15", notice_url: "https://www.court.gov.cn/fabu/xiangqing/508031.html" },
];

export function chinaCaseCitation(item: CasePublication) {
  const number = Number(/^指导(?:性)?案例\s*(\d+)\s*号/.exec(item.title.normalize("NFKC").trim())?.[1]);
  const notice = noLongerGuiding.find((row) => row.numbers.includes(number));
  return {
    source_id: `${CHINA_LEGAL_ID_PREFIX}case:${item.id}`,
    kind: "guiding_case_publication" as const,
    title: item.title,
    url: item.url,
    published_at: item.date,
    ...(notice && { no_longer_guiding: { effective_at: notice.effective_at, notice_url: notice.notice_url } }),
  };
}

function normalizedName(value: string) {
  return value.normalize("NFKC").trim().replace(/^《(.+)》$/, "$1");
}

function findLawVersions(db: DatabaseSync, name: string, partial = false) {
  const predicate = partial ? "instr(n.name, ?) > 0" : "n.name = ?";
  return db.prepare(`SELECT ${LAW_RECORD} FROM laws l WHERE l.work_id IN (
    SELECT DISTINCT named.work_id FROM law_names n JOIN laws named ON named.id = n.law_id
    WHERE ${predicate} LIMIT 8
  ) ORDER BY l.status = 'current' DESC, l.effective_at DESC, l.released_at DESC LIMIT 40`)
    .all(name) as unknown as LawVersion[];
}

// Article designations are formal identifiers. Only a complete designation at the
// end of a law reference is split; ordinary title and full-text queries stay intact.
const formalArticle = /第([0-9零〇一二两三四五六七八九十百千]+)条(?:之([0-9零〇一二两三四五六七八九十百千]+))?$/u;

export function splitLawArticle(reference: string) {
  const compact = reference.normalize("NFKC").replace(/\s+/gu, "");
  const match = formalArticle.exec(compact);
  return match && match.index > 0 ? { law: normalizedName(compact.slice(0, match.index)), article: match[0] } : null;
}

// Index both spellings independently so mixed identifiers retain the exact
// inserted article. Converting just Arabic components avoids guessing the
// meaning of malformed Chinese numerals or accidentally matching the base article.
export function chineseArticleNumeral(value: string) {
  if (!/^\d+$/u.test(value)) return value;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 9999) return value;
  const digits = "零一二三四五六七八九";
  let result = "";
  let zero = false;
  for (const [pos, ch] of [...String(n)].reverse().entries()) {
    if (ch === "0") {
      if (result) zero = true;
    } else {
      result = digits[Number(ch)] + ["", "十", "百", "千"][pos] + (zero ? "零" : "") + result;
      zero = false;
    }
  }
  return result.replace(/^一十/u, "十");
}

export function findChinaLawArticle(db: DatabaseSync, id: string, article: string) {
  const number = article.normalize("NFKC").replace(/\s+/gu, "");
  const match = formalArticle.exec(number);
  const display = match?.index === 0
    ? `第${chineseArticleNumeral(match[1])}条${match[2] ? "之" + chineseArticleNumeral(match[2]) : ""}` : number;
  const key = match?.index === 0 && /^\d+$/.test(match[1]) && (!match[2] || /^\d+$/.test(match[2]))
    ? [match[1], ...(match[2] ? [match[2]] : [])].map(Number).join("-") : number;
  return db.prepare(`SELECT number, number_display, text FROM articles
    WHERE law_id = ? AND (number = ? OR number_display IN (?, ?)) ORDER BY position LIMIT 1`)
    .get(id, key, number, display) as unknown as Article | undefined;
}

function searchLawBody(db: DatabaseSync, terms: string[]) {
  const indexed = terms.filter((term) => [...term].length >= 3);
  const ftsQuery = indexed.map((term) => `"${term.replaceAll('"', '""')}"`).join(" AND ");
  const literals = terms.filter((term) => !indexed.includes(term));
  const table = indexed.length ? "article_search JOIN articles a ON a.rowid = article_search.rowid" : "articles a";
  const predicates = [...(indexed.length ? ["article_search MATCH ?"] : []), ...literals.map(() => "instr(a.text, ?) > 0")];
  const rows = db.prepare(`SELECT ${LAW_RECORD}, a.number, a.number_display, a.text
    FROM ${table} JOIN laws l ON l.id = a.law_id WHERE ${predicates.join(" AND ")}
    ORDER BY l.status = 'current' DESC, ${indexed.length ? "article_search.rank," : ""} l.effective_at DESC LIMIT 12`)
    .all(...(indexed.length ? [ftsQuery] : []), ...literals) as unknown as (LawVersion & Article)[];
  return rows.map((row) => ({ ...chinaLawCitation(row), ...relatedNpcDecisions(db,row), article: row.number_display, text_excerpt: formatChinaLawArticle(row).slice(0, 180) }));
}

export function searchChinaLegalLibrary(db: DatabaseSync, args: {
  query: string;
  kind: "law" | "case" | "all";
  law?: string;
  article?: string;
  asOf?: string;
}): ChinaLegalSearchResult {
  const coverage = chinaLegalCoverage(db);
  const name = normalizedName(args.law || args.query);
  const terms = args.query.trim().normalize("NFKC").split(/\s+/).filter(Boolean).slice(0, 8);
  let laws = args.kind === "case" ? [] : findLawVersions(db, name);
  const matchedName = laws.length > 0;
  if (args.kind !== "case" && !laws.length && name) laws = findLawVersions(db, name, true);
  if (args.asOf) {
    const date = args.asOf;
    // Keep all known versions inspectable. Prioritize the last known version
    // that had begun by the requested date, with its limits shown explicitly.
    const order = (law: LawVersion) => !law.effective_at ? 2 : law.effective_at > date ? 1 : 0;
    laws.sort((first, second) => order(first) - order(second) ||
      (second.effective_at ?? "").localeCompare(first.effective_at ?? ""));
  }
  const lawHits = laws.map((law) => {
    const article = args.article ? findChinaLawArticle(db, law.id, args.article) : undefined;
    return {
      ...chinaLawCitation(law, args.asOf, coverage.law_snapshot, coverage.npc_checked_at),
      ...relatedNpcDecisions(db,law,args.asOf),
      ...(args.article && { article_found: !!article }),
      ...(article && { article: article.number_display, text_excerpt: formatChinaLawArticle(article).slice(0, 180) }),
    };
  });
  const caseNumber = args.query.trim().normalize("NFKC").match(/^(?:指导(?:性)?\s*案例\s*)?(?:第\s*)?(\d{1,4})\s*号?$/)?.[1];
  const caseTerms = caseNumber ? [`案例${Number(caseNumber)}号`] : terms;
  const cases = args.kind === "law" || !caseTerms.length ? [] : db.prepare(`SELECT * FROM cases
    WHERE ${caseTerms.map(() => "instr(title, ?) > 0").join(" AND ")} ORDER BY date DESC, id DESC LIMIT 12`)
    .all(...caseTerms) as unknown as CasePublication[];
  const bodyHits = args.kind !== "case" && !matchedName && !args.law && terms.length
    ? searchLawBody(db, terms) : [];
  const matchedCases = new Map(cases.map(item => [item.id, chinaCaseCitation(item)]));
  if (args.kind !== "law" && !caseNumber && terms.length) {
    for (const { item, section, excerpt } of searchCasePassages(db, args.query)) {
      matchedCases.set(item.id, { ...chinaCaseCitation(item), ...(excerpt && { match_section: section, text_excerpt: excerpt }) });
    }
  }
  return { coverage, hits: [...lawHits, ...bodyHits, ...Array.from(matchedCases.values()).slice(0,12)] };
}

export function loadChinaLaw(db: DatabaseSync, id: string) {
  const law = db.prepare(`SELECT ${LAW_RECORD} FROM laws l WHERE l.id = ?`).get(id) as unknown as LawVersion | undefined;
  if (!law) return undefined;
  const articles = db.prepare("SELECT number, number_display, text FROM articles WHERE law_id = ? ORDER BY position")
    .all(id) as unknown as Article[];
  if (!articles.length) return undefined;
  return { law, articles };
}

export function loadChinaCase(db: DatabaseSync, id: string) {
  return db.prepare("SELECT * FROM cases WHERE id = ?").get(id) as unknown as CasePublication | undefined;
}

/** A URL can only resolve to the exact published item already in our index. */
export function chinaLegalIdForUrl(db: DatabaseSync, url: string) {
  const detail = npcDetailUrl(url);
  const title = detail?.searchParams.get("title");
  detail?.searchParams.delete("title");
  const candidates = db.prepare(`SELECT id, title, effective_at, source_url FROM laws
    WHERE source_url IN (?, ?) OR id = ?`).all(url, detail?.href ?? url,
      url === criminalLaw2024.url ? criminalLaw2024.id : null) as unknown as LawLink[];
  const law = candidates.find((row) => {
    const published = lawSourceUrl(row);
    if (published === url) return true;
    return detail && npcDetailUrl(published) && detail.href === row.source_url && (!title || title === row.title);
  });
  if (law) return `${CHINA_LEGAL_ID_PREFIX}law:${law.id}`;
  const item = db.prepare("SELECT id FROM cases WHERE url = ?").get(url);
  return item ? `${CHINA_LEGAL_ID_PREFIX}case:${item.id}` : undefined;
}

export function formatChinaLawArticle(article: Article) {
  return article.text.startsWith(article.number_display) ? article.text : `${article.number_display}　${article.text}`;
}
