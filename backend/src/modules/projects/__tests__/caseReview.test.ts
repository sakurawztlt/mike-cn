import { describe, expect, it } from "vitest";
import { parseCaseReview } from "../projects.caseReview";
import { checkDraftReferences } from "../projects.caseReferences";
import type { ReadEvidence } from "../projects.caseSources";

const page1 = "[Page 1]\nCopied label [Page 7]\n合同";
const page2 = "[Page 2]\n合同\n2024年7月1日 实收 35,400.00 元";
const origin: ReadEvidence = {
  source: {
    id: "p",
    number: 4,
    filename: "a.pdf",
    version_number: 1,
    locator: "p. 1",
    input: "text",
  },
  material: { text: page1 + "\n\n" + page2, pageStarts: [0, page1.length + 2] },
};
const event = {
  date: "2024-07-01",
  status: "recorded",
  fact: "实收 35,400 元",
  citations: [{ number: 4, quote: "2024年7月1日实收35,400.00元" }],
};
const lookup = (ref: { law: string; article: string }) => ref;

describe("case material anchoring", () => {
  it("checks only literal RMB equations in fen, written evidence numbers and real calendar dates", () => {
    const checks = checkDraftReferences(
      "证据一、二、十一，证据１。2024年2月29日及2025年2月29日。7,350元×7个月=73,500元。0.1元+0.2元=0.30元。1.00元-1.25元=0.25元。",
      [],
      lookup,
    );
    expect(checks).toMatchObject([
      { kind: "evidence", number: 1 },
      { kind: "evidence", number: 2 },
      { kind: "evidence", number: 11 },
      { kind: "invalid_date", literal: "2025年2月29日" },
      { kind: "calculation", matches: false, expected: "51450.00" },
      { kind: "calculation", matches: true, expected: "0.30" },
      { kind: "calculation", matches: false, expected: "-0.25" },
    ]);
    expect(
      checkDraftReferences("证据一般。价格 2万元 × 2 = 4 万元。1元+2元+3元=6元。", [], lookup),
    ).toEqual([]);
  });
  it("uses only actual PDF page boundaries and distinguishes unknown dates from matching dates", () => {
    const timeline = [
      { ...event, date: "2024-02-31" },
      { ...event, date: "2025-07-07", citations: [{ number: 4, quote: "合同" }] },
      event,
    ];
    const result = parseCaseReview(
      JSON.stringify({ timeline, issues: [], findings: [] }),
      [origin],
      undefined,
      lookup,
    )!;
    expect(result.timeline.map((entry) => entry.date)).toEqual(["2024-07-01", "2025-07-07", null]);
    expect(result.timeline[0]).toMatchObject({
      date_matched: true,
      citations: [{ number: 4, page: 2, match: "text", quote: "2024年7月1日 实收 35,400.00 元" }],
    });
    expect(result.timeline[1].citations[0].page).toBeUndefined();
    expect(result.timeline[1].date_matched).toBe(false);
    expect(result.timeline[2].date_matched).toBe(false);
  });

  it("recovers the original PDF radical but never accepts a substring of a different amount", () => {
    const source = {
      ...origin,
      material: { text: "第⼀版合同⽉服务费为7300元，余额为1,300.75元。" },
    };
    const citations = ["第一版合同月服务费为7300元", "300元", "300.75元", "1,300"].map((quote) => ({
      number: 4,
      quote,
    }));
    const reply = { timeline: [{ ...event, citations }], issues: [], findings: [] };
    const result = parseCaseReview(JSON.stringify(reply), [source], undefined, lookup)!;
    expect(result.timeline[0].citations.map((ref) => ref.match)).toEqual([
      "text",
      "unmatched",
      "unmatched",
      "unmatched",
    ]);
    expect(result.timeline[0].citations[0].quote).toBe("第⼀版合同⽉服务费为7300元");
  });

  it("never presents a changed amount or fabricated passage as original text", () => {
    const raw = {
      timeline: [
        {
          ...event,
          citations: [
            { number: 4, quote: "实收 35,400.90 元" },
            { number: 1, quote: "虚构" },
          ],
        },
      ],
      issues: [],
      checked: ["amount"],
      findings: [
        {
          category: "amount",
          problem: "金额不同",
          passage: "总计 100 元",
          suggestion: "核对原件",
          citations: [],
        },
      ],
    };
    const result = parseCaseReview(JSON.stringify(raw), [origin], { text: "总计 101 元" }, lookup)!;
    expect(result.timeline[0].citations).toEqual([{ number: 4, match: "unmatched" }]);
    expect(result.findings[0].passage).toBeNull();
    expect(parseCaseReview(JSON.stringify(raw), [origin], undefined, lookup)?.findings).toEqual([]);
  });

  it.each(["{}", "not json", '{"timeline":[],"issues":[],"findings":[]}'])(
    "rejects incomplete or empty output",
    (raw) => {
      expect(parseCaseReview(raw, [origin], undefined, lookup)).toBeNull();
    },
  );
});
