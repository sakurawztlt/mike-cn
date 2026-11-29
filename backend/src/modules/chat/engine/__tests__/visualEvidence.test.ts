import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocStore } from "../types";
import type { Db } from "../../../../lib/supabase";

const storage = vi.hoisted(() => ({ openFileStream: vi.fn(), downloadFileIfAvailable: vi.fn() }));
vi.mock("../../../../lib/storage", async (original) => ({
  ...(await original<typeof import("../../../../lib/storage")>()),
  openFileStream: storage.openFileStream,
  downloadFileIfAvailable: storage.downloadFileIfAvailable,
}));

import { runToolCalls } from "../tools/toolDispatcher";
import type { TurnReadState } from "../tools/documentOps";

const photoBytes = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const photoStore: DocStore = new Map([
  ["doc-0", { filename: "Evidence.png", file_type: "png", storage_path: "private/source.png" }],
  ["doc-1", { filename: "Agreement.docx", file_type: "docx", storage_path: "", inline_text: "Payment is due on delivery." }],
]);
const read = { id: "read", function: { name: "read_document", arguments: '{"doc_id":"doc-0"}' } };
const fetch = { id: "fetch", function: { name: "fetch_documents", arguments: '{"doc_ids":["doc-0","doc-1"]}' } };

function run(call: typeof read, docs: DocStore = photoStore, state?: TurnReadState, bytes = 0, nativePdfInput = false) {
  const write = vi.fn();
  return runToolCalls([call], docs, "fixture-user", {} as Db, write,
    undefined, undefined, undefined, undefined, state, undefined, undefined, undefined, "nonce",
    { visualBudget: { count: 0, bytes, pdfPages: 0 }, nativePdfInput },
  ).then((result) => ({ result, write }));
}

describe("chat photo reads", () => {
  beforeEach(() => {
    storage.openFileStream.mockReset().mockImplementation(async () => Readable.from([photoBytes]));
  });

  it("opens only the authorized source and records a successful read without image bytes in events", async () => {
    const state: TurnReadState = new Map();
    const { result, write } = await run(read, photoStore, state);
    expect(storage.openFileStream).toHaveBeenCalledWith("private/source.png", { signal: undefined });
    expect(result.toolMedia?.get("read")).toEqual([{ label: "doc-0", mediaType: "image/png", bytes: photoBytes }]);
    expect(result.docsRead).toEqual([expect.objectContaining({ filename: "Evidence.png" })]);
    expect(JSON.stringify(write.mock.calls)).toContain("doc_read");
    expect(JSON.stringify(write.mock.calls)).not.toContain(photoBytes.toString("base64"));
    expect(JSON.stringify(result.toolResults)).not.toContain("private/source.png");
    expect(JSON.stringify(result.toolResults)).toContain("copy/search spelling");
    expect((await run(read, photoStore, state)).result.toolMedia).toBeUndefined();
    expect(storage.openFileStream).toHaveBeenCalledOnce();
  });

  it("reads mixed text and photos in a batch while keeping photo bytes separate", async () => {
    const { result } = await run(fetch);
    expect(result.toolMedia?.get("fetch")?.[0].bytes).toEqual(photoBytes);
    expect(JSON.stringify(result.toolResults)).toContain("Payment is due on delivery.");
    expect(result.docsRead.map(({ filename }) => filename)).toEqual(["Evidence.png", "Agreement.docx"]);
  });

  it("does not fetch storage for an absent document and does not mark failed photos as read", async () => {
    const unavailable = await run(read, new Map());
    expect(unavailable.result.toolMedia).toBeUndefined();
    expect(storage.openFileStream).not.toHaveBeenCalled();
    const state: TurnReadState = new Map();
    const limited = await run(read, photoStore, state, 16 * 1024 * 1024 - 1);
    expect(limited.result.docsRead).toEqual([]);
    expect(limited.result.toolMedia).toBeUndefined();
    expect(JSON.stringify(limited.result.toolResults)).toContain("remaining visual-reading limit");
    expect(state.size).toBe(0);
  });
});


function onePagePdf(pageContent: string): ArrayBuffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(pageContent)} >>\nstream\n${pageContent}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const offsets: number[] = [];
  let body = "%PDF-1.7\n";
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(body)).buffer;
}

describe("chat PDF reads", () => {
  const pdfStore: DocStore = new Map([
    ["doc-0", { filename: "Exhibit.pdf", file_type: "pdf", storage_path: "private/exhibit.pdf" }],
  ]);

  beforeEach(() => {
    storage.downloadFileIfAvailable.mockReset();
  });

  it("sends the unchanged textless PDF as evidence while leaving read events free of bytes", async () => {
    const scanned = onePagePdf("0 0 0 rg 50 650 160 40 re f");
    storage.downloadFileIfAvailable.mockResolvedValue(scanned);
    const { result, write } = await run(read, new Map(pdfStore), undefined, 0, true);
    expect(result.toolMedia?.get("read")).toEqual([
      { label: "doc-0", mediaType: "application/pdf", bytes: Buffer.from(scanned) },
    ]);
    expect(JSON.stringify(result.toolResults)).toContain("original PDF is supplied");
    expect(JSON.stringify(result.toolResults)).not.toContain("needs OCR");
    expect(result.docsRead.map(({ filename }) => filename)).toEqual(["Exhibit.pdf"]);
    expect(JSON.stringify(write.mock.calls)).not.toContain(Buffer.from(scanned).toString("base64"));
    expect(storage.downloadFileIfAvailable).toHaveBeenCalledOnce();
  });

  it("keeps the text read for ordinary PDFs and leaves scans as text-only notices for unverified providers", async () => {
    storage.downloadFileIfAvailable.mockResolvedValue(onePagePdf("BT /F1 16 Tf 40 650 Td (Payment due) Tj ET"));
    const ordinary = (await run(read, new Map(pdfStore), undefined, 0, true)).result;
    expect(ordinary.toolMedia).toBeUndefined();
    expect(JSON.stringify(ordinary.toolResults)).toContain("Payment due");

    storage.downloadFileIfAvailable.mockResolvedValue(onePagePdf("0 0 0 rg 50 650 160 40 re f"));
    const scan = (await run(read, new Map(pdfStore))).result;
    expect(scan.toolMedia).toBeUndefined();
    expect(JSON.stringify(scan.toolResults)).toContain("needs OCR");
  });
});
