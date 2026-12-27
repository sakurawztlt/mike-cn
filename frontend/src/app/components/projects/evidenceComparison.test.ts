import { expect, it } from "vitest";
import type { ComparisonDocument, ProjectEvidenceItem } from "@mike/contracts";
import {
    alternateEdition,
    changedWords,
    comparisonUrl,
    evidenceChanges,
} from "./evidenceComparison";

function doc(...pages: string[]): ComparisonDocument {
    return {
        document_id: "d",
        version_id: "v",
        filename: "维保合同.pdf",
        file_type: "pdf",
        evidence_number: 1,
        item_id: "one",
        version_number: 1,
        pages,
    };
}

it("aligns paragraphs across PDF pages and highlights complete financial figures and terms", () => {
    const changes = evidenceChanges({
        before: doc("第⼀条 总则。", "月服务费7,350.50元。期限7个月。质保条款不变。"),
        after: doc("第一条 总则。月服务费9,600.50元。期限8个月。质保条款不变。"),
    });
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ numeric: true, before: { page: 2 }, after: { page: 1 } });
    expect(changedWords(changes[0]).filter((part) => part.type !== "equal")).toEqual([
        { type: "removed", text: "7,350.50" },
        { type: "added", text: "9,600.50" },
    ]);
    expect(
        changedWords(changes[1])
            .filter((part) => part.type !== "equal")
            .map((p) => p.text),
    ).toEqual(["7", "8"]);
});

it("does not cascade a newly inserted clause down the document", () => {
    const before = doc("甲方。\n乙方。\n第一条。\n第二条。\n签字。");
    const after = doc("甲方。\n付款方式。\n乙方。\n第一条。\n第二条。");
    const result = evidenceChanges({ before, after });
    expect(result).toEqual([
        { before: undefined, after: { page: 1, position: 2, text: "付款方式。" }, numeric: false },
        { before: { page: 1, position: 5, text: "签字。" }, after: undefined, numeric: false },
    ]);
    expect(evidenceChanges({ before, after: before })).toEqual([]);
});

it("flags written money, durations and changed units even when digits stay the same", () => {
    const changes = evidenceChanges({
        before: doc(
            "第一版。报价10元。人民币柒仟叁佰伍拾元整。七个工作日。逾期每日3%。自验收后5日内。",
        ),
        after: doc(
            "第二版。报价10万元。人民币玖仟陆佰元整。八个工作日。逾期每日3‰。自验收后5个月内。",
        ),
    });
    expect(changes.map((change) => change.numeric)).toEqual([false, true, true, true, true, true]);
    expect(
        changedWords(changes[2])
            .filter((part) => part.type !== "equal")
            .map((part) => part.text),
    ).toEqual(["柒仟叁佰伍拾", "玖仟陆佰"]);
});

it("keeps formatting-only amounts and ordinary words out of the number filter", () => {
    const changes = evidenceChanges({
        before: doc("一方应支付10 元。按期付款。"),
        after: doc("另一方应支付10元。付款另行协商。"),
    });
    expect(changes.filter((change) => change.numeric)).toEqual([]);
});

it("keeps changes distinct near both ends of a long contract", () => {
    const common = Array.from({ length: 1500 }, (_, i) => "约定" + i + "。").join("");
    const before = doc("原文。" + common + "终止。");
    const after = doc("前言。原文。" + common + "终止。附件。");
    expect(evidenceChanges({ before, after }).map((row) => row.after?.text)).toEqual([
        "前言。",
        "附件。",
    ]);
});

it("isolates a changed fee in a long clause and links sentences to their actual Word paragraph", () => {
    const common = "合同附件及服务记录".repeat(190);
    const original = (fee: number) => ({
        ...doc("标题\n适用范围。" + common + fee + "元" + common + "。"),
        file_type: "docx",
    });
    const changes = evidenceChanges({ before: original(7350), after: original(9600) });
    expect(changes[0].before?.position).toBe(2);
    expect(changedWords(changes[0]).filter((part) => part.type !== "equal")).toEqual([
        { type: "removed", text: "7350" },
        { type: "added", text: "9600" },
    ]);
});

it("compares a pin to the exact active version, including an unfiled active copy", () => {
    const filed: ProjectEvidenceItem = {
        id: "e1",
        number: 1,
        document_id: "doc",
        version_id: "v1",
        version_number: 1,
        current_version_id: "v2",
        filename: "test.docx",
        file_type: "docx",
        availability: "available",
        purpose: "",
        locator: "",
        missing: "",
        updated_at: "r1",
    };
    const other = { ...filed, id: "e2", number: 2, version_id: "v2", version_number: 2 };
    expect(alternateEdition(filed, [filed, { ...other, document_id: "different" }])).toBe(
        "current",
    );
    expect(alternateEdition(filed, [filed, other])).toBe(other);
    expect(alternateEdition(filed, [filed, { ...other, availability: "changed" }])).toBeUndefined();
    expect(alternateEdition(other, [other, filed])).toBe(filed);
    expect(alternateEdition({ ...filed, availability: "changed" }, [other])).toBeUndefined();
    expect(comparisonUrl("p/1", "e1", "e2")).toBe(
        "/projects/p%2F1/evidence?view=compare&before=e1&after=e2",
    );
});
