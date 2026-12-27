import type { CaseAuthority, CaseReference, ProjectEvidenceItem } from "@mike/contracts";
import { z } from "zod";
import {
  CHINA_LEGAL_ID_PREFIX,
  chineseArticleNumeral,
  findChinaLawArticle,
  formatChinaLawArticle,
  getChinaLegalLibrary,
  searchChinaLegalLibrary,
} from "../../lib/chinaLegalLibrary";

function shortTitle(name: string) {
  return name
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/^《(.+)》$/, "$1")
    .replace(/^中华人民共和国/u, "");
}

/** Use the version selected by the library, even if only an older version has the cited article. */
export function caseAuthorityLookup(asOf?: string) {
  const cache = new Map<string, CaseAuthority>();
  return ({ law, article }: Pick<CaseAuthority, "law" | "article">): CaseAuthority => {
    const key = JSON.stringify([law, article]);
    const cached = cache.get(key);
    if (cached) return cached;
    const result: CaseAuthority = { law, article };
    cache.set(key, result);
    const db = getChinaLegalLibrary();
    if (!db) return result;
    const { hits } = searchChinaLegalLibrary(db, {
      kind: "law",
      query: law,
      law,
      article,
      asOf,
    });
    const edition = hits.find(
      (hit) => hit.kind === "legislation" && shortTitle(hit.title) === shortTitle(law),
    );
    if (edition?.kind !== "legislation" || !edition.article_found) return result;
    const id = edition.source_id.slice((CHINA_LEGAL_ID_PREFIX + "law:").length);
    const original = findChinaLawArticle(db, id, article);
    if (!original) return result;
    result.source = {
      title: edition.title,
      url: edition.url,
      text: formatChinaLawArticle(original),
      effective_at: edition.effective_at,
      status: edition.as_of_status ?? edition.snapshot_status,
      amendments: (edition.related_decisions ?? []).map(({ title, url }) => ({ title, url })),
    };
    return result;
  };
}

export type AuthorityLookup = ReturnType<typeof caseAuthorityLookup>;

function evidenceNumber(label: string) {
  if (/^\d+$/.test(label)) return Number(label);
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let digit = 0;
  for (const ch of label) {
    if (units[ch]) {
      total += (digit || 1) * units[ch];
      digit = 0;
    } else {
      digit = "零一二三四五六七八九".indexOf(ch);
    }
  }
  const value = total + digit;
  return chineseArticleNumeral(String(value)) === label ? value : null;
}

// Work in fen. Only complete, standalone RMB equalities are mechanical
// checks. Ranges, rates and chained expressions need their context.
function fen(text: string) {
  const [yuan, fraction = ""] = text.replaceAll(",", "").split(".");
  return BigInt(yuan) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function* literalChecks(draft: string): Generator<Extract<CaseReference, { literal: string }>> {
  const dates = /(?<!\d)(\d{4})(?:年(\d{1,2})月(\d{1,2})日|-(\d{1,2})-(\d{1,2}))(?!\d)/gu;
  for (const match of draft.matchAll(dates)) {
    const date = [
      match[1],
      (match[2] ?? match[4]).padStart(2, "0"),
      (match[3] ?? match[5]).padStart(2, "0"),
    ].join("-");
    if (!z.iso.date().safeParse(date).success) yield { kind: "invalid_date", literal: match[0] };
  }
  const money = /(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,15})(?:\.\d{1,2})?/.source;
  const equation = new RegExp(
    `(${money})\\s*元\\s*([×*xX+-])\\s*(${money})\\s*(元|次|个月|天|期|月|件)?\\s*=\\s*(${money})\\s*元`,
    "gu",
  );
  for (const match of draft.matchAll(equation)) {
    const [literal, left, operator, right, unit, stated] = match;
    const before = draft.slice(0, match.index).trimEnd();
    const after = draft.slice(match.index + literal.length).trimStart();
    if (/[\d.×*/+−-]$|\d,$/u.test(before) || /^[×*/+=-]/u.test(after)) continue;
    let expected: bigint;
    if (operator === "+" || operator === "-") {
      if (unit !== "元") continue;
      expected = operator === "+" ? fen(left) + fen(right) : fen(left) - fen(right);
    } else {
      if (unit === "元" || right.includes(".")) continue;
      expected = fen(left) * BigInt(right.replaceAll(",", ""));
    }
    const digits = (expected < 0n ? -expected : expected).toString().padStart(3, "0");
    yield {
      kind: "calculation",
      literal,
      matches: expected === fen(stated),
      expected: (expected < 0n ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2),
    };
  }
}

/** Identify explicit statute and article pairs, without inferring applicability. */
export function* citedProvisions(draft: string) {
  const seen = new Set<string>();
  const numeral = "[0-9零〇一二两三四五六七八九十百千]{1,12}";
  const provision = `第\\s*${numeral}\\s*条(?:之${numeral})?`;
  const citations = new RegExp(
    `《([^《》\\n]{1,140})》\\s*(${provision}(?:\\s*[、,]\\s*${provision})*)`,
    "gu",
  );
  for (const match of draft.matchAll(citations)) {
    const law = match[1].replace(/\s+/gu, "");
    for (const token of match[2].split(/[、,]/u)) {
      const article = token.replace(/\s+/gu, "");
      const key = law + article;
      if (seen.has(key)) continue;
      seen.add(key);
      yield { law, article };
    }
  }
}

// Only literal citation syntax is scanned here. Deciding what a filing asserts
// and whether a cited source supports it belongs to the model and reviewer.
export function checkDraftReferences(
  text: string,
  items: ProjectEvidenceItem[],
  lookup: AuthorityLookup,
): CaseReference[] | null {
  const draft = text.normalize("NFKC");
  const seen = new Set<string>();
  const references: CaseReference[] = [];
  const byNumber = new Map(items.map((entry) => [entry.number, entry]));
  const label = /(?:\d{1,9}(?!\d)|[零一二三四五六七八九十百千]{1,9}(?=号|[\s、,。:;()”“]|$))/
    .source;
  const filing = new RegExp(
    `(?:证据(?:编号)?|Evidence)\\s*[#:]?\\s*(${label}(?:\\s*、\\s*${label})*)`,
    "giu",
  );
  for (const group of draft.matchAll(filing)) {
    for (const value of group[1].split("、")) {
      const number = evidenceNumber(value.trim());
      if (number === null) continue;
      const key = String(number);
      if (seen.has(key)) continue;
      seen.add(key);
      if (references.length >= 80) return null;
      const item = byNumber.get(number);
      references.push(
        item
          ? {
              kind: "evidence",
              number,
              status: item.availability === "available" ? "filed" : "unavailable",
              item_id: item.id,
              filename: item.filename,
              version_number: item.version_number,
            }
          : { kind: "evidence", number, status: "absent" },
      );
    }
  }
  for (const citation of citedProvisions(draft)) {
    if (references.length >= 80) return null;
    references.push({ kind: "law", authority: lookup(citation) });
  }
  const numericText = text.replace(/[０-９，．＝＋－＊⼀-⿕]/gu, (char) => char.normalize("NFKC"));
  for (const check of literalChecks(numericText)) {
    if (seen.has(check.literal)) continue;
    if (references.length >= 80) return null;
    seen.add(check.literal);
    references.push(check);
  }
  return references;
}
