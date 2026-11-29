import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { uploadFileMock } = vi.hoisted(() => ({
  uploadFileMock: vi.fn(),
}));

vi.mock("../../../../lib/storage", () => ({
  downloadFile: vi.fn(),
  generatedDocKey: (userId: string, docId: string, filename: string) =>
    `generated/${userId}/${docId}/${filename}`,
  uploadFile: (...args: unknown[]) => uploadFileMock(...args),
}));

vi.mock("../../../../lib/downloadTokens", () => ({
  buildDownloadUrl: () => "/download/test-token",
}));

import { generateDocx } from "../tools/documentOps";

function fakeDb() {
  return {
    rpc: vi.fn(async () => ({ data: { id: "version-1", version_number: 1 }, error: null })),
    from(table: string) {
      const result = { data: null, error: null };
      const query: Record<string, unknown> = {};
      query.insert = vi.fn(() => query);
      query.select = vi.fn(() => query);
      query.update = vi.fn(() => query);
      query.eq = vi.fn(() => query);
      query.single = vi.fn(async () => ({
        data: { id: table === "documents" ? "doc-1" : "version-1" },
        error: null,
      }));
      query.then = (
        resolve: (value: typeof result) => unknown,
        reject?: (error: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject);
      return query;
    },
  };
}

async function generatedXml(options: {
  sections: unknown[];
  numberSections?: boolean;
}): Promise<{ documentXml: string; numberingXml: string; relationships: string }> {
  let bytes: ArrayBuffer | undefined;
  uploadFileMock.mockImplementationOnce(
    async (_key: string, uploaded: ArrayBuffer) => {
      bytes = uploaded;
    },
  );

  const result = await generateDocx(
    "Generated document",
    options.sections,
    "test-user",
    fakeDb() as never,
    options.numberSections === undefined
      ? undefined
      : { numberSections: options.numberSections },
  );

  expect(result).not.toHaveProperty("error");
  expect(bytes).toBeDefined();
  const archive = await JSZip.loadAsync(bytes!);
  const documentXml = await archive.file("word/document.xml")!.async("string");
  const numberingXml = await archive.file("word/numbering.xml")!.async("string");
  return { documentXml, numberingXml, relationships: await archive.file("word/_rels/document.xml.rels")!.async("string") };
}

function paragraphContaining(xml: string, text: string): string {
  return (
    xml
      .match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)
      ?.find((paragraph) => paragraph.includes(text)) ?? ""
  );
}

beforeEach(() => {
  uploadFileMock.mockReset();
});

it("keeps a labelled team evidence link clickable without printing its Markdown syntax", async () => {
  const url="https://example.org/projects/test/evidence?item=receipt";
  const {documentXml,relationships}=await generatedXml({sections:[{content:`See [证据1原件](${url}) for the amount.`}]});
  expect(relationships).toContain(url);expect(documentXml).toContain("证据1原件");expect(documentXml).not.toContain("[证据1原件]");
});

it("prints a readable legal citation in a client table and keeps the complete official URL in the Word relationship", async () => {
  const url = "https://flk.npc.gov.cn/detail?title=%E6%B0%91%E6%B3%95%E5%85%B8&id=fixture";
  const label = "《民法典》第五百零九条（国家法律法规数据库）";
  const { documentXml, relationships } = await generatedXml({ sections: [{
    table: { headers: ["依据"], rows: [[`[${label}](${url})`]] },
  }] });
  expect(documentXml).toContain(label);
  expect(documentXml).not.toContain("%E6%B0");
  expect(relationships).toContain(url.replace("&", "&amp;"));
});

it("embeds usable source links in prose and table cells while retaining the surrounding wording", async () => {
  const court = "https://www.court.gov.cn/fabu/xiangqing/364641.html";
  const law = "https://flk.npc.gov.cn/detail?id=fixture&view=full";
  const { documentXml, relationships } = await generatedXml({ sections: [{
    heading: "出处", content: `原文（${court}）。参见附件。`, table: { headers: ["法条"], rows: [[`${law}。`]] },
  }] });
  expect(documentXml.match(/<w:hyperlink\b/g)).toHaveLength(2);
  expect(relationships).toContain(`Target="${court}"`);
  expect(relationships).toContain(`Target="${law.replace("&", "&amp;")}"`);
  expect(documentXml).toContain("）。参见附件。");
});

describe("generateDocx numbering", () => {
  it("leaves demand-letter headings and prose unnumbered by default", async () => {
    const { documentXml } = await generatedXml({
      sections: [
        {
          heading: "Demand for Payment",
          content:
            "We represent the claimant.\nPayment is required within ten days.",
        },
      ],
    });

    expect(paragraphContaining(documentXml, "DEMAND FOR PAYMENT")).not.toContain(
      "<w:numPr>",
    );
    expect(
      paragraphContaining(documentXml, "We represent the claimant."),
    ).not.toContain("<w:numPr>");
    expect(
      paragraphContaining(documentXml, "Payment is required within ten days."),
    ).not.toContain("<w:numPr>");
  });

  it("numbers only headings when legal section numbering is requested", async () => {
    const { documentXml } = await generatedXml({
      numberSections: true,
      sections: [
        {
          heading: "Payment Terms",
          content: "Payment is due monthly.\nInvoices are payable in ten days.",
        },
      ],
    });

    expect(paragraphContaining(documentXml, "PAYMENT TERMS")).toContain(
      "<w:numPr>",
    );
    expect(paragraphContaining(documentXml, "Payment is due monthly.")).not.toContain(
      "<w:numPr>",
    );
    expect(
      paragraphContaining(documentXml, "Invoices are payable in ten days."),
    ).not.toContain("<w:numPr>");
  });

  it("preserves manually typed numbering when automatic numbering is off", async () => {
    const { documentXml } = await generatedXml({
      sections: [{ content: "1. This reference is intentional." }],
    });
    const paragraph = paragraphContaining(
      documentXml,
      "1. This reference is intentional.",
    );

    expect(paragraph).toContain("1. This reference is intentional.");
    expect(paragraph).not.toContain("<w:numPr>");
  });

  it("renders explicit bullets as bullets rather than legal clauses", async () => {
    const { documentXml, numberingXml } = await generatedXml({
      numberSections: true,
      sections: [
        {
          heading: "Requirements",
          content: "- First item\n- Second item",
        },
      ],
    });

    const first = paragraphContaining(documentXml, "First item");
    const second = paragraphContaining(documentXml, "Second item");
    expect(first).toContain("<w:numPr>");
    expect(second).toContain("<w:numPr>");
    expect(first).not.toContain("- First item");
    expect(second).not.toContain("- Second item");
    expect(numberingXml).toContain('<w:numFmt w:val="bullet"/>');
  });
});
