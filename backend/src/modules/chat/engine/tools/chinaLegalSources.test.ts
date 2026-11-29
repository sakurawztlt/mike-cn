import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DocIndex, DocStore } from "../types";
import type { Db } from "../../../../lib/supabase";

const fixture = vi.hoisted(() => ({ db: undefined as DatabaseSync | undefined, readPage: vi.fn() }));
vi.mock("../../../../lib/chinaLegalLibrary", async (original) => ({
  ...(await original<typeof import("../../../../lib/chinaLegalLibrary")>()),
  getChinaLegalLibrary: () => fixture.db,
}));
vi.mock("../../../../lib/webSearch/pageReader", async (original) => ({
  ...(await original<typeof import("../../../../lib/webSearch/pageReader")>()),
  readPublicHtmlArticle: fixture.readPage,
}));

import { readChinaLegalSource, searchChinaLegalSources } from "./chinaLegalSources";
import { runToolCalls } from "./toolDispatcher";
import { getSourceDocument } from "../../../source-documents/sourceDocuments.service";

const oldId = "cn-legal:law:company-old";
const currentId = "cn-legal:law:company-current";
const caseId = "cn-legal:case:331181";
const caseUrl = "https://www.court.gov.cn/fabu/xiangqing/331181.html";
const caseText = "范例裁判理由，仅用于测试原文引用。";

beforeAll(() => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(resolve(__dirname, "../../../../../scripts/china-legal-schema.sql"), "utf8"));
  db.exec(`
    INSERT INTO library_info VALUES ('law_snapshot', '2026-09-30');
    INSERT INTO laws VALUES
      ('company-old', 'company', '中华人民共和国公司法', 'law', '全国人大常委会', NULL, '2018-10-26', '2018-10-26', NULL, 'amended', 'https://flk.npc.gov.cn/detail?id=old', NULL, NULL),
      ('company-current', 'company', '中华人民共和国公司法', 'law', '全国人大常委会', NULL, '2023-12-29', '2024-07-01', NULL, 'current', 'https://flk.npc.gov.cn/detail?id=current', NULL, NULL),
      ('missing-date', 'some-law', '某法规', 'law', NULL, NULL, NULL, NULL, NULL, 'unknown', 'https://flk.npc.gov.cn/detail?id=unknown', NULL, NULL);
    INSERT INTO law_names VALUES ('公司法', 'company-old'), ('公司法', 'company-current'), ('某法规', 'missing-date');
    INSERT INTO articles VALUES
      ('company-old', '47', '第四十七条', '历史版本测试正文。', 1),
      ('company-current', '47', '第四十七条', '现行版本测试正文含注册资本。', 1),
      ('company-current', '48', '第四十八条', '这是下一条。', 2),
      ('company-current', '48-1', '第四十八条之一', '附加条文测试。', 3);
    INSERT INTO article_search(article_search) VALUES ('rebuild');
    INSERT INTO cases VALUES ('331181', '指导案例167号：买卖合同纠纷案', '2021-11-11', '${caseUrl}');
  `);
  fixture.db = db;
});

beforeEach(() => {
  fixture.readPage.mockReset();
  fixture.readPage.mockResolvedValue({ url: caseUrl, text: caseText });
});

afterAll(() => fixture.db?.close());

describe("China legal sources", () => {
  it("opens an indexed NPC edition by its titled public link and its legacy URL", async () => {
    const title = "中华人民共和国公司法";
    const bare = "https://flk.npc.gov.cn/detail?id=old";
    const link = new URL("https://flk.npc.gov.cn/detail");
    link.searchParams.set("title", title);
    link.searchParams.set("id", "old");
    expect(searchChinaLegalSources({ law: "公司法", article: "第47条", as_of: "2024-06-30" })).toMatchObject({
      hits: expect.arrayContaining([expect.objectContaining({ source_id: oldId, url: link.href })]),
    });
    for (const url of [bare, link.href]) {
      expect(await readChinaLegalSource({ url })).toMatchObject({ ok: true, reference: { source_id: oldId, url: link.href } });
    }
    link.searchParams.set("title", "其他法规");
    expect((await readChinaLegalSource({ url: link.href })).ok).toBe(false);
  });

  it("keeps the 2021 and consolidated 2024 Criminal Law sources distinct in both directions", async () => {
    const db = fixture.db!;
    const bare = "https://flk.npc.gov.cn/detail?id=ff808181796a636a0179822a19640c92";
    const revised = "https://fgk.chinatax.gov.cn/zcfgk/c100009/c5212248/content.html";
    for (const [id, date] of [["flk-criminal-law-1997", "2024-03-01"], ["prior-criminal", "2021-03-01"]]) {
      db.prepare("INSERT INTO laws (id, work_id, title, effective_at, status, source_url) VALUES (?, 'criminal', '中华人民共和国刑法', ?, 'current', ?)").run(id, date, bare);
      db.prepare("INSERT INTO articles VALUES (?, '165', '第一百六十五条', '示例正文', 1)").run(id);
    }
    expect(await readChinaLegalSource({ source_id: "cn-legal:law:flk-criminal-law-1997" })).toMatchObject({ reference: { url: revised } });
    expect(await readChinaLegalSource({ url: revised })).toMatchObject({ reference: { effective_at: "2024-03-01" } });
    expect(await readChinaLegalSource({ url: bare })).toMatchObject({ reference: { effective_at: "2021-03-01" } });
  });

  it("shows a later official decision mentioning the law only once it was published", () => {
    const db=fixture.db!;
    db.exec("CREATE TABLE npc_decision_mentions(law_title TEXT,decision_id TEXT); INSERT INTO npc_decision_mentions VALUES ('中华人民共和国公司法','npc:notice'); INSERT INTO laws (id,work_id,title,level,released_at,effective_at,status,source_url) VALUES ('npc:notice','notice','修改有关法律的决定','修改、废止的决定','2026-11-06','2026-11-07','unknown','https://flk.npc.gov.cn/detail?id=notice')");
    const query={kind:"law",law:"公司法",article:"第47条"};
    const before=searchChinaLegalSources({...query,as_of:"2026-11-05"});
    const after=searchChinaLegalSources({...query,as_of:"2026-11-06"});
    expect(JSON.stringify(before)).not.toContain('npc:notice');expect(JSON.stringify(after)).toContain('cn-legal:law:npc:notice');
    db.exec("DELETE FROM laws WHERE id='npc:notice';DROP TABLE npc_decision_mentions");
  });

  it("shows historical candidates, their successor date and the requested article", () => {
    const result = searchChinaLegalSources({ law: "《公司法》", article: "第47条", as_of: "2020-01-02" });
    expect(result).toMatchObject({ hits: [
      expect.objectContaining({ source_id: oldId, next_version_effective_at: "2024-07-01",
        article_found: true, article: "第四十七条", text_excerpt: "第四十七条　历史版本测试正文。",
        as_of_status: "当日版本候选，仍须核对过渡规定" }),
      expect.objectContaining({ source_id: currentId, as_of_status: "当日尚未施行" }),
    ] });
    expect(searchChinaLegalSources({ law: "某法规", as_of: "2024-01-01" })).toMatchObject({ hits: [{
      as_of_status: "当日效力待核验",
    }] });
    expect(searchChinaLegalSources({ law: "公司法", as_of: "2024-02-30" })).toHaveProperty("error");
  });

  it.each(["公司法 第47条", "《公司法》第四十七条", "《公司法》 第 ４７ 条"])(
    "resolves a complete formal reference pasted into the search field: %s", async (query) => {
      const result = searchChinaLegalSources({ kind: "law", query });
      expect(result).toMatchObject({ hits: [expect.objectContaining({ source_id: currentId, article_found: true, article: "第四十七条" }), expect.anything()] });
      // With a date the website sends the search field in the `law` field as well.
      expect(searchChinaLegalSources({ kind: "law", query, law: query, as_of: "2024-06-30" })).toMatchObject({
        hits: [expect.objectContaining({ source_id: oldId, article: "第四十七条" }), expect.anything()],
      });
    },
  );

  it.each(["第48条之一", "第四十八条之1", "第 ４８ 条 之 一", "48-1"])(
    "resolves the same inserted article in the search and reading tools: %s", async (article) => {
      expect(searchChinaLegalSources({ law: "公司法", article })).toMatchObject({ hits: [
        expect.objectContaining({ source_id: currentId, article: "第四十八条之一" }),
        expect.objectContaining({ source_id: oldId, article_found: false }),
      ] });
      expect(await readChinaLegalSource({ source_id: currentId, article })).toMatchObject({ selectedText: "第四十八条之一　附加条文测试。" });
    },
  );

  it("finds text outside law titles, including a short Chinese word", () => {
    for (const query of ["注册资本", "资本"]) {
      expect(searchChinaLegalSources({ kind: "law", query })).toEqual(expect.objectContaining({ hits: [expect.objectContaining({
        source_id: currentId, article: "第四十七条", text_excerpt: expect.stringContaining("注册资本"),
      })] }));
    }
  });

  it("reads the named law version and resolves the same origin link from the source panel", async () => {
    const result = await readChinaLegalSource({ source_id: oldId, article: "第四十七条" });
    expect(result).toMatchObject({ ok: true, selectedText: "第四十七条　历史版本测试正文。" });
    const panel = await getSourceDocument({} as Db, { userId: "u", documentId: oldId });
    expect(panel).toMatchObject({ ok: true, document: {
      provider: "china_legal", quote_verification: "exact", type: "legislation",
      actions: [{ type: "link", url: `https://flk.npc.gov.cn/detail?title=${encodeURIComponent("中华人民共和国公司法")}&id=old` }],
      subdocuments: [expect.objectContaining({ text: "第四十七条　历史版本测试正文。" })],
    } });
    expect((await readChinaLegalSource({ source_id: oldId, article: "48" })).ok).toBe(false);
  });

  it.each(["167", "指导案例第１６７号", "指导性案例 第167号"])(
    "finds the same indexed case by number when searched as %s",
    (query) => {
      expect(searchChinaLegalSources({ kind: "case", query })).toMatchObject({
        hits: [{ source_id: caseId, url: caseUrl }],
      });
    },
  );

  it("registers an official case as a citable source through the normal chat tool dispatcher", async () => {
    expect(searchChinaLegalSources({ kind: "case", query: "指导性案例167号" })).toMatchObject({ hits: [
      expect.objectContaining({ source_id: caseId, url: caseUrl }),
    ] });
    const docStore: DocStore = new Map();
    const docIndex: DocIndex = {};
    const result = await runToolCalls([{
      id: "read", function: { name: "read_cn_legal_source", arguments: JSON.stringify({ source_id: caseId }) },
    }], docStore, "u", {} as Db, vi.fn(), undefined, undefined, docIndex);
    const handle = result.externalSourceHandles?.get("read");
    expect(handle).toBeTruthy();
    expect(docStore.get(handle!)).toMatchObject({ inline_text: caseText, external_source: {
      type: "case", actions: [{ type: "link", url: caseUrl }],
    } });
    expect(result.toolResults[0]).toMatchObject({ content: expect.stringContaining(caseUrl) });
    expect(fixture.readPage).toHaveBeenCalledWith(caseUrl, ".txt_txt", undefined);
  });

  it("keeps the official link when a case page cannot be read and rejects unindexed URLs", async () => {
    fixture.readPage.mockRejectedValue(new Error("Unavailable"));
    expect(await readChinaLegalSource({ url: caseUrl })).toMatchObject({ ok: false, reference: { url: caseUrl } });
    fixture.readPage.mockClear();
    expect((await readChinaLegalSource({ url: "https://www.court.gov.cn/other" })).ok).toBe(false);
    expect(fixture.readPage).not.toHaveBeenCalled();
  });
});
