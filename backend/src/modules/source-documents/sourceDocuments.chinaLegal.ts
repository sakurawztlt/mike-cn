import { cachedCaseText } from "../../lib/chinaCaseIndex";
import {
  CHINA_LEGAL_ID_PREFIX,
  chinaCaseCitation,
  chinaLawCitation,
  relatedNpcDecisions,
  chinaLegalCoverage,
  findChinaLawArticle,
  formatChinaLawArticle,
  getChinaLegalLibrary,
  loadChinaCase,
  loadChinaLaw,
  searchChinaLegalLibrary,
  splitLawArticle,
} from "../../lib/chinaLegalLibrary";
import type { ExternalSource, SourceDocument } from "../../lib/sourceDocuments";
import { readPublicHtmlArticle, readWebPage } from "../../lib/webSearch/pageReader";
import type { SourceProvider } from "./sourceDocuments.types";

function inputText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function searchChinaLegalSources(args: Record<string, unknown>) {
  const query = inputText(args.query);
  const requestedLaw = inputText(args.law);
  const requestedArticle = inputText(args.article);
  const asOf = inputText(args.as_of);
  const kind = args.kind ?? (requestedLaw ? "law" : "all");
  if ((!query && !requestedLaw) || query.length > 300 || requestedLaw.length > 200 || requestedArticle.length > 40 ||
      (kind !== "law" && kind !== "case" && kind !== "all")) {
    return { error: "请输入简短的检索词或法规名。" };
  }
  const reference = kind === "case" ? null : splitLawArticle(requestedLaw || query);
  const law = reference?.law ?? requestedLaw;
  const article = requestedArticle || reference?.article || "";
  if (kind === "case" && !query) return { error: "请输入案例标题关键词或指导性案例编号。" };
  if ((article || asOf) && !law) return { error: "按条号或时点检索时，请同时提供法规名称。" };
  if (asOf) {
    const date = new Date(asOf);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== asOf) {
      return { error: "请填写有效的 YYYY-MM-DD 日期。" };
    }
  }
  const db = getChinaLegalLibrary();
  if (!db) return { error: "当前实例尚未安装中国法资料库。", unavailable: true as const };
  return searchChinaLegalLibrary(db, { query, kind, law: law || undefined, article: article || undefined, asOf: asOf || undefined });
}

function buildSource(
  documentId: string,
  title: string,
  type: "case" | "legislation",
  url: string,
  metadata: SourceDocument["metadata"],
  body: string,
): ExternalSource {
  return {
    text: body,
    document: {
      document_id: documentId, title, type, metadata, quotes: [],
      actions: [{ type: "link", url }],
      subdocuments: [{ document_id: `${documentId}:text`, title, type: "html" }],
    },
  };
}

type ChinaLegalRead =
  | { ok: true; source: ExternalSource; reference: Record<string, unknown>; selectedText: string }
  | { ok: false; error: string; reference?: Record<string, unknown> };

export async function readChinaLegalDocument(
  documentId: string,
  options: { article?: string; signal?: AbortSignal } = {},
): Promise<ChinaLegalRead> {
  const id = /^cn-legal:(law|case):([\w:-]{1,160})$/.exec(documentId);
  if (!id) return { ok: false, error: "请使用中国法检索返回的来源编号。" };
  const db = getChinaLegalLibrary();
  if (!db) return { ok: false, error: "当前实例尚未安装中国法资料库。" };

  if (id[1] === "law") {
    const item = loadChinaLaw(db, id[2]);
    if (!item) return { ok: false, error: "这个法规版本在本地库中没有可读取的正文。" };
    const { law, articles } = item;
    const coverage = chinaLegalCoverage(db);
    const reference = { ...chinaLawCitation(law,undefined,coverage.law_snapshot,coverage.npc_checked_at), ...relatedNpcDecisions(db,law), ...coverage };
    const article = options.article ? findChinaLawArticle(db, law.id, options.article) : undefined;
    if (options.article && !article) return { ok: false, error: "该版本中未找到指定条文。", reference };
    const text = articles.map(formatChinaLawArticle).join("\n\n");
    const metadata = [
      { label: "版本状态", value: reference.snapshot_status },
      ...(reference.related_decisions??[]).map(d=>({label:"提及本法的后续决定（须核对适用条款）",value:d.title})),
      ...(law.document_number ? [{ label: "文号", value: law.document_number }] : []),
      ...(law.issuing_body ? [{ label: "制定机关", value: law.issuing_body }] : []),
      ...(law.effective_at ? [{ label: "施行日期", value: law.effective_at }] : []),
      ...(law.repealed_at ? [{ label: "废止日期", value: law.repealed_at }] : []),
      ...(law.id.startsWith("npc:") && law.source_checked_at ? [{ label: "人大目录核查", value: law.source_checked_at.slice(0,10) }] :
          law.id.startsWith("moj:") && law.source_checked_at ? [{ label:"司法部核查",value:law.source_checked_at.slice(0,10) }] :
          coverage.law_snapshot ? [{ label:"法规快照",value:coverage.law_snapshot }] : []),
    ];
    const title = law.effective_at ? `${law.title}（${law.effective_at}版）` : law.title;
    return {
      ok: true, reference: { ...reference, ...(article && { article: article.number_display }) },
      selectedText: article ? formatChinaLawArticle(article) : text,
      source: buildSource(documentId, title, "legislation", reference.url, metadata, text),
    };
  }

  const item = loadChinaCase(db, id[2]);
  if (!item) return { ok: false, error: "当前目录中找不到这个最高法发布条目。" };
  const reference = chinaCaseCitation(item);
  try {
    const reprint = item.id === "reprint-45";
    const cached = cachedCaseText(db, item.id, item.url);
    const page = cached ? {url:item.url, text:cached} : reprint
      ? await readWebPage(item.url, { signal: options.signal })
      : await readPublicHtmlArticle(item.url, ".txt_txt", options.signal);
    const finalUrl = new URL(page.url);
    const official = finalUrl.origin === "https://www.court.gov.cn" &&
      finalUrl.pathname.endsWith(`/xiangqing/${item.id}.html`);
    let body = page.text;
    if (!cached && reprint && finalUrl.href === "https://xcxfy.hbfy.gov.cn/upload/file/20180307/6365600900432411979655274.pdf") {
      // The table of contents puts the case title on the same line. Match the
      // standalone case heading and stop at the following case.
      const heading = /^[ \t]*指导案例[ \t]*45[ \t]*号[ \t]*$/mu.exec(body);
      const next = heading && /^[ \t]*指导案例[ \t]*46[ \t]*号[ \t]*$/mu.exec(body.slice(heading.index + heading[0].length));
      body = heading && next ? body.slice(heading.index, heading.index + heading[0].length + next.index).trim() : "";
      if (!/裁判\s*要点/u.test(body)) body = "";
    } else if (!cached && !official) {
      body = "";
    }
    if (!body.trim()) return { ok: false, error: "官方发布页无法按原编号核验，请打开原链接。", reference };
    return {
      ok: true, reference, selectedText: body,
      source: buildSource(documentId, item.title, "case", item.url, [
        { label: "出处", value: reprint ? "湖北法院网 · 最高人民法院指导性案例全编（1–56 号）" : "最高人民法院 · 指导性案例发布栏目" },
        ...(item.date ? [{ label: "发布日期", value: item.date }] : []),
        ...(reference.no_longer_guiding ? [{ label: "参照状态", value: `${reference.no_longer_guiding.effective_at} 起不再参照` }] : []),
      ], body),
    };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { ok: false, error: "暂时无法读取官方发布页，请使用原链接核验。", reference };
  }
}

export const chinaLegalSourceProvider: SourceProvider = {
  id: "china_legal",
  ownsDocumentId: (id) => id.startsWith(CHINA_LEGAL_ID_PREFIX),
  quoteVerification: "exact",
  async fetch({ documentId }) {
    const result = await readChinaLegalDocument(documentId);
    if (!result.ok) return { ok: false, kind: "not_found", detail: result.error };
    const { document, text } = result.source;
    return {
      ok: true,
      document: {
        ...document,
        subdocuments: document.subdocuments?.map((part) => ({ ...part, text })),
      },
    };
  },
};
