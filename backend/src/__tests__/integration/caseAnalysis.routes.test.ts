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

describe("saved report handover", () => {
  const review = (file: object) =>
    request(app)
      .post("/projects/p/evidence/review-report")
      .set("Authorization", "Bearer test")
      .send(file);

  async function storedReport(overrides: object = {}) {
    const generated = await post({
      mode: "references",
      items: [],
      as_of: "2024-06-30",
      draft,
      ...overrides,
    }).expect(200);
    const bytes = Buffer.from(generated.body.word_base64, "base64");
    const hash = contentSha256(bytes);
    mock.open.mockImplementation(async () => Readable.from([bytes]));
    const file = {
      id: pin.id,
      filename: "renamed.docx",
      file_type: "docx",
      storage_path: "private/report",
      content_sha256: hash,
      version_number: 1,
      created_at: "2026-10-02T00:00:00Z",
      document: { project_id: "p", archived_at: null, current_version_id: pin.id },
    };
    supabaseState.tables.document_versions = { data: file, error: null };
    return {
      bytes,
      record: file,
      input: { kind: "file", document_id: pin.id, version_id: pin.id, content_sha256: hash },
    };
  }

  it("reopens an older renamed Word report, checks its source links and separates other changes", async () => {
    const file = await storedReport();
    const modified = { ...row, updated_at: "2026-10-03T00:00:00Z" };
    supabaseState.tables.project_evidence.data = [
      modified,
      { ...modified, number: 15, id: "other" },
    ];
    const response = await review(file.input).expect(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toMatchObject({
      mode: "references",
      as_of: "2024-06-30",
      citations: [{ number: 7, item: { id: pin.id }, updated: true }],
      unresolved: [{ number: 88, item: null }],
      other_updates: [{ number: 15 }],
      provisions: [
        {
          at_date: {
            law: "公司法",
            article: "第四十七条",
            source: { effective_at: "2018-10-26", text: expect.stringContaining("历史测试正文") },
          },
          current: {
            law: "公司法",
            article: "第四十七条",
            source: { effective_at: "2024-07-01", text: expect.stringContaining("现行测试正文") },
          },
        },
      ],
      provisions_truncated: false,
    });
    expect(response.text).not.toMatch(
      /secret\/storage|private\/report|content_sha256|filed_sha256/,
    );
    const checked = await post({ mode: "references", items: [], draft: file.input }).expect(200);
    expect(checked.body.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "evidence", number: 7, status: "filed" }),
        expect.objectContaining({ kind: "law" }),
      ]),
    );
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("keeps a missing same-number provision unresolved and does not invent a date for undated reports", async () => {
    const cited = { kind: "text", text: "《公司法》第四十八条。" };
    const dated = await storedReport({ draft: cited });
    const old = await review(dated.input).expect(200);
    expect(old.body.provisions[0].at_date.source.text).toContain("仅旧版收录");
    expect(old.body.provisions[0].current.source).toBeUndefined();
    const undated = await storedReport({ draft: cited, as_of: undefined });
    const current = await review(undated.input).expect(200);
    expect(current.body.as_of).toBeNull();
    expect(current.body.provisions).toEqual([
      { current: { law: "公司法", article: "第四十八条" } },
    ]);
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("never rebinds a removed evidence link to a reused label, even for a viewer", async () => {
    const file = await storedReport();
    mock.access.mockResolvedValue({
      ok: true,
      projectRole: "viewer",
      project: { id: "p", org_id: "org" },
    });
    supabaseState.tables.project_evidence.data = [
      { ...row, id: "replacement" },
      { ...row, id: "newly-filed", number: 88 },
    ];
    const res = await review(file.input).expect(200);
    expect(res.body.citations).toMatchObject([{ number: 7, item: null }]);
    expect(res.body.unresolved).toMatchObject([{ number: 88, item: { id: "newly-filed" } }]);
    expect(mock.select).not.toHaveBeenCalled();
  });

  it.each([
    [
      "foreign project",
      "word/_rels/document.xml.rels",
      "/projects/p/evidence",
      "/projects/another/evidence",
    ],
    ["invalid page", "word/_rels/document.xml.rels", "?item=", "?page=oops&amp;item="],
    ["relative target", "word/_rels/document.xml.rels", "/projects/p/evidence", ""],
    ["invalid law date", "word/document.xml", "2024-06-30", "2024-06-31"],
  ])("rejects a report with %s before reusing any selection", async (_, path, from, to) => {
    const file = await storedReport();
    const word = await JSZip.loadAsync(file.bytes);
    const xml = await word.file(path)!.async("string");
    expect(xml).toContain(from);
    word.file(path, xml.replace(from, to));
    const edited = await word.generateAsync({ type: "nodebuffer" });
    file.input.content_sha256 = file.record.content_sha256 = contentSha256(edited);
    mock.open.mockResolvedValueOnce(Readable.from([edited]));
    await review(file.input).expect(400);
    expect(mock.open).toHaveBeenCalledOnce();
  });

  it("does not silently lose a broken link, or accept a conflicting second label for the same relationship", async () => {
    const file = await storedReport();
    const word = await JSZip.loadAsync(file.bytes);
    const path = "word/document.xml";
    const xml = await word.file(path)!.async("string");
    const link = xml
      .match(/<w:hyperlink\b.*?<\/w:hyperlink>/gs)!
      .find((tag) => tag.includes("证据7"))!;
    for (const replacement of [
      link.replace(/r:id="[^"]+"/, 'r:id="missing"'),
      link + link.replace("证据7", "证据9"),
    ]) {
      word.file(path, xml.replace(link, replacement));
      const edited = await word.generateAsync({ type: "nodebuffer" });
      file.input.content_sha256 = file.record.content_sha256 = contentSha256(edited);
      mock.open.mockResolvedValueOnce(Readable.from([edited]));
      await review(file.input).expect(400);
    }
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("detects a saved edition changing during extraction", async () => {
    const file = await storedReport();
    const replacement = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph("unrelated")] }] }),
    );
    mock.open.mockResolvedValueOnce(Readable.from([replacement]));
    await review(file.input).expect(409);
  });

  it("denies an unrelated, changed or inaccessible report before opening storage", async () => {
    const file = await storedReport();
    mock.access.mockResolvedValueOnce({ ok: false });
    await review(file.input).expect(404);
    file.record.document.current_version_id = "new";
    await review(file.input).expect(409);
    file.record.document.project_id = "other";
    await review(file.input).expect(404);
    expect(mock.open).not.toHaveBeenCalled();
  });
});

describe("compare filed editions", () => {
  const second = { ...pin, id: "00000000-0000-4000-8000-000000000031" };
  const compare = (after: object, before: object = pin) =>
    request(app)
      .post("/projects/p/evidence/compare")
      .set("Authorization", "Bearer test")
      .send({ before, after });

  it("compares two versions of the same file in the requested order with no model call", async () => {
    const file = (text: string) =>
      Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph(text)] }] }));
    const bytes = [await file("月费7350元。"), await file("月费9600元。")];
    const rows = [pin, second].map((selection, n) => ({
      ...row,
      ...selection,
      number: 7 + n,
      file_type: "docx",
      filename: "terms.docx",
      version_id: selection.id,
      version_number: n + 1,
      filed_sha256: contentSha256(bytes[n]),
      version: { ...row.version, storage_path: String(n), content_sha256: contentSha256(bytes[n]) },
    }));
    supabaseState.tables.project_evidence.data = rows;
    mock.open.mockImplementation(async (path: string) => Readable.from([bytes[Number(path)]]));
    const res = await compare(pin, second).expect(200);
    expect(res.body).toMatchObject({
      before: { evidence_number: 8, version_id: second.id, pages: ["月费9600元。"] },
      after: { evidence_number: 7, version_id: pin.id, pages: ["月费7350元。"] },
    });
    expect(res.text).not.toMatch(/storage_path|content_sha256|private team note/);
    expect(mock.model).not.toHaveBeenCalled();
    expect(mock.select).not.toHaveBeenCalled();
    mock.open.mockResolvedValueOnce(Readable.from([bytes[1]]));
    await compare(second).expect(409);
  });

  it("shows images for manual comparison and rechecks access after the read", async () => {
    supabaseState.tables.project_evidence.data = [
      row,
      { ...row, ...second, version_id: second.id, number: 9 },
    ];
    const res = await compare(second).expect(200);
    expect(res.body.before.pages).toBeNull();
    mock.access
      .mockResolvedValueOnce({ ok: true, projectRole: "editor", project: { org_id: "org" } })
      .mockResolvedValueOnce({ ok: false });
    await compare(second).expect(404);
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("offers original comparison for a Word file without extractable text", async () => {
    const bytes = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph("")] }] }),
    );
    const hash = contentSha256(bytes);
    supabaseState.tables.project_evidence.data = [
      row,
      {
        ...row,
        ...second,
        version_id: second.id,
        number: 8,
        file_type: "docx",
        filename: "scan.docx",
        filed_sha256: hash,
        version: { ...row.version, content_sha256: hash },
      },
    ];
    mock.open.mockResolvedValueOnce(Readable.from([bytes]));
    const res = await compare(second).expect(200);
    expect(res.body.after).toMatchObject({ version_id: second.id, pages: null });
    expect(mock.model).not.toHaveBeenCalled();
  });

  it("rejects stale, duplicated or foreign selections", async () => {
    await compare(pin).expect(400);
    await compare(second).expect(409);
    await compare({ kind: "file", document_id: pin.id, version_id: second.id }).expect(404);
    await compare({ ...second, storage_path: "private" }).expect(422);
    expect(mock.open).not.toHaveBeenCalled();
  });

  it("allows the unfiled current edition of the same document and rejects a stale selection", async () => {
    const doc = "00000000-0000-4000-8000-000000000032";
    const after = { kind: "file", document_id: doc, version_id: second.id, content_sha256: digest };
    const document = { ...row.document, current_version_id: second.id };
    const pinned = {
      ...row,
      document_id: doc,
      version: { ...row.version, document_id: doc },
      document,
    };
    supabaseState.tables.project_evidence.data = [pinned];
    const current = {
      document,
      file_type: "png",
      filename: "current.png",
      version_number: 3,
      content_sha256: digest,
      storage_path: "private/path",
    };
    supabaseState.tables.document_versions = { data: current, error: null };
    const response = await compare(after).expect(200);
    expect(response.body.after).toMatchObject({
      document_id: doc,
      version_id: second.id,
      version_number: 3,
      item_id: null,
      pages: null,
    });
    supabaseState.tables.project_evidence.data = [
      pinned,
      { ...pinned, ...second, version_id: second.id, number: 8 },
    ];
    await compare(after).expect(409);
    supabaseState.tables.project_evidence.data = [pinned];
    document.current_version_id = "changed";
    await compare(after).expect(409);
    expect(mock.model).not.toHaveBeenCalled();
  });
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
