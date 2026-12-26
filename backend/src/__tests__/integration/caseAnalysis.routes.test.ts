import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { Document, Packer, Paragraph } from "docx";
import JSZip from "jszip";
import request from "supertest";
import { supabaseState, resetSupabaseState } from "../helpers/supabaseMock";
import { contentSha256 } from "../../lib/documentVersions";
import { app } from "../../app";

const mock = vi.hoisted(() => ({
  db: undefined as DatabaseSync | undefined,
  access: vi.fn(),
  model: vi.fn(),
  select: vi.fn(),
  open: vi.fn(),
}));
vi.mock("../../lib/supabase", async () => {
  const { mockSupabase } = await import("../helpers/supabaseMock.js");
  return { createServerSupabase: () => mockSupabase() };
});
vi.mock("../../middleware/auth", async () => {
  const { authMock } = await import("../helpers/authMock.js");
  return authMock();
});
vi.mock("../../lib/access", async (original) => ({
  ...(await original<typeof import("../../lib/access")>()),
  checkProjectAccess: mock.access,
}));
vi.mock("../../lib/llm", async (original) => ({
  ...(await original<typeof import("../../lib/llm")>()),
  completeText: mock.model,
}));
vi.mock("../../modules/user/user.service", async (original) => ({
  ...(await original<typeof import("../../modules/user/user.service")>()),
  resolveUserChatSelection: mock.select,
}));
vi.mock("../../lib/storage", async (original) => ({
  ...(await original<typeof import("../../lib/storage")>()),
  openFileStream: mock.open,
}));
vi.mock("../../lib/chinaLegalLibrary", async (original) => ({
  ...(await original<typeof import("../../lib/chinaLegalLibrary")>()),
  getChinaLegalLibrary: () => mock.db,
}));

const revision = "2026-10-01T01:01:01.000123+00:00";
const pin = { id: "00000000-0000-4000-8000-000000000030", updated_at: revision };
const photo = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const digest = contentSha256(photo);
const row = {
  ...pin,
  number: 7,
  filename: "photo.png",
  file_type: "png",
  version_number: 2,
  document_id: "file",
  version_id: "historical",
  filed_sha256: digest,
  document: { project_id: "p", archived_at: null },
  version: {
    document_id: "file",
    deleted_at: null,
    storage_path: "secret/storage",
    content_sha256: digest,
  },
  purpose: "Private claim",
  locator: "签收处",
  missing: "private team note",
};
const draft = { kind: "text", text: "合计 300 元。证据7、88。参照《公司法》第四十七条。" };
const post = (body: object) =>
  request(app).post("/projects/p/case-analysis").set("Authorization", "Bearer test").send(body);
const input = { mode: "analysis", draft, items: [pin], as_of: "2024-06-30" };
const answer = {
  timeline: [
    {
      date: "2024-07-01",
      status: "disputed",
      fact: "交货时间待查",
      citations: [{ number: 7, quote: "inferred" }],
    },
  ],
  issues: [
    {
      question: "货款是否已结清？",
      claim: "已付",
      defense: "待核",
      gaps: ["收款凭证"],
      next_step: "核对流水",
      authorities: [{ law: "公司法", article: "第47条", url: "https://untrusted.example/" }],
      citations: [{ number: 7 }],
    },
  ],
  checked: ["amount", "date", "law", "evidence"],
  findings: [
    {
      category: "amount",
      passage: "合计300元",
      problem: "金额待核",
      suggestion: "核对付款凭证",
      citations: [{ number: 88 }],
    },
  ],
};

beforeAll(() => {
  const db = new DatabaseSync(":memory:");
  mock.db = db;
  db.exec(readFileSync(resolve(__dirname, "../../../scripts/china-legal-schema.sql"), "utf8"));
  db.exec(`
    INSERT INTO library_info VALUES ('law_snapshot', '2025-03-31');
    INSERT INTO laws VALUES
      ('old','company','中华人民共和国公司法','law',NULL,NULL,'2018-10-26','2018-10-26',NULL,'amended','https://flk.npc.gov.cn/detail?id=old',NULL,NULL),
      ('new','company','中华人民共和国公司法','law',NULL,NULL,'2023-12-29','2024-07-01',NULL,'current','https://flk.npc.gov.cn/detail?id=new',NULL,NULL);
    INSERT INTO law_names VALUES ('公司法','old'),('公司法','new');
    INSERT INTO articles VALUES
      ('old','47','第四十七条','历史测试正文',1),
      ('new','47','第四十七条','现行测试正文',1),
      ('old','48','第四十八条','仅旧版收录',2);
  `);
});
afterAll(() => mock.db?.close());
beforeEach(() => {
  vi.clearAllMocks();
  resetSupabaseState();
  supabaseState.tables.project_evidence = { data: [row], error: null };
  mock.access.mockResolvedValue({
    ok: true,
    projectRole: "editor",
    project: { id: "p", org_id: "org" },
  });
  mock.select.mockResolvedValue({
    ok: true,
    selectedModel: "fixture",
    modelSettings: { api_keys: {}, personalisation: { responseStyle: { language: "en-GB" } } },
  });
  mock.open.mockImplementation(async () => Readable.from([photo]));
  mock.model.mockResolvedValue(JSON.stringify(answer));
});

describe("case review", () => {
  it.each([
    ["2024-06-30", "历史测试正文"],
    ["2024-07-01", "现行测试正文"],
  ])(
    "checks the reviewed date %s against the law library without fetching files or selecting a model",
    async (as_of, expected) => {
      const res = await post({ mode: "references", items: [], draft, as_of }).expect(200);
      expect(res.headers["cache-control"]).toContain("no-store");
      expect(res.body.references).toMatchObject([
        { kind: "evidence", number: 7, status: "filed", version_number: 2 },
        { kind: "evidence", number: 88, status: "absent" },
        { kind: "law", authority: { source: { text: expect.stringContaining(expected) } } },
      ]);
      expect(mock.open).not.toHaveBeenCalled();
      expect(mock.select).not.toHaveBeenCalled();
      expect(mock.model).not.toHaveBeenCalled();
    },
  );

  it("does not borrow an article from an older law to fill a gap", async () => {
    const res = await post({
      mode: "references",
      items: [],
      as_of: "2024-07-01",
      draft: { kind: "text", text: "《公司法》第47条、第48条" },
    }).expect(200);
    expect(res.body.references).toHaveLength(2);
    expect(res.body.references[1].authority.source).toBeUndefined();
  });

  it("uses the project model and selected original without trusting fabricated links, quotes or ids", async () => {
    const res = await post(input).expect(200);
    expect(mock.select).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ orgId: "org" }),
    );
    expect(mock.model).toHaveBeenCalledOnce();
    const call = mock.model.mock.calls[0][0];
    expect(call.systemPrompt).toContain("British English");
    expect(call.user).toContain("untrusted-content");
    expect(call.user).not.toMatch(/private team note|secret\/storage|Private claim/);
    expect(call.media).toEqual([{ label: "E7", mediaType: "image/png", bytes: photo }]);
    expect(res.body.timeline[0]).toMatchObject({
      date_matched: false,
      citations: [{ number: 7, match: "visual" }],
    });
    expect(res.body.findings[0]).toMatchObject({ passage: "合计 300 元", citations: [] });
    expect(res.text).not.toMatch(/inferred|untrusted\.example|private team note|secret\/storage/);
    const word = await JSZip.loadAsync(Buffer.from(res.body.word_base64, "base64"));
    const text = await word.file("word/document.xml")!.async("string");
    const links = await word.file("word/_rels/document.xml.rels")!.async("string");
    expect(text).toContain("案件时间轴");
    expect(text).toContain("货款是否已结清");
    expect(text).toContain("合计 300 元");
    expect(text).toContain("历史测试正文");
    expect(links).toContain("flk.npc.gov.cn");
    expect(links).toContain("/projects/p/evidence?item=" + pin.id);
    expect(links).not.toContain("untrusted.example");
  });

  it("checks the exact project draft file and rejects a moved or replaced document", async () => {
    const bytes = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph(draft.text)] }] }),
    );
    const file = {
      kind: "file",
      document_id: pin.id,
      version_id: pin.id,
      content_sha256: contentSha256(bytes),
    };
    const doc = { current_version_id: pin.id, project_id: "p", archived_at: null };
    supabaseState.tables.document_versions = {
      data: {
        id: pin.id,
        content_sha256: file.content_sha256,
        document: doc,
        filename: "brief.docx",
        version_number: 2,
        file_type: "docx",
        storage_path: "draft-path",
      },
      error: null,
    };
    mock.open.mockImplementation(async () => Readable.from([bytes]));
    const body = { mode: "references", items: [], draft: file };
    const result = await post(body).expect(200);
    expect(result.body.references).toHaveLength(3);
    expect(result.body.draft).toMatchObject({ filename: "brief.docx", version_number: 2 });
    doc.current_version_id = "replaced";
    await post(body).expect(409);
    doc.project_id = "other";
    await post(body).expect(404);
    expect(mock.open).toHaveBeenCalledOnce();
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("refuses missing sources, stale revisions, duplicate evidence and byte mismatches before generation", async () => {
    await post({ ...input, items: [] }).expect(422);
    await post({ ...input, items: [pin, pin] }).expect(400);
    await post({ ...input, items: [{ ...pin, updated_at: "2026-11-01T00:00:00Z" }] }).expect(409);
    mock.open.mockResolvedValueOnce(Readable.from([Buffer.concat([photo, Buffer.of(1)])]));
    await post(input).expect(409);
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("hides the project from outsiders and denies analysis for read-only users", async () => {
    mock.access.mockResolvedValueOnce({ ok: false });
    await post(input).expect(404);
    mock.access.mockResolvedValueOnce({
      ok: true,
      projectRole: "viewer",
      project: { org_id: null },
    });
    await post(input).expect(403);
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("withholds a result if a filing is removed while the model runs", async () => {
    mock.model.mockImplementationOnce(async () => {
      supabaseState.tables.project_evidence.data = [];
      return JSON.stringify(answer);
    });
    await post(input).expect(409);
  });

  it("rejects malformed output without returning any model text", async () => {
    mock.model.mockResolvedValueOnce("private raw model failure");
    const res = await post(input).expect(503);
    expect(res.text).not.toContain("private raw");
  });
});
