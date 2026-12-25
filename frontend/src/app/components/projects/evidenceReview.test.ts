import { expect, it } from "vitest";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { reviewEvidence } from "./evidenceReview";

const item: ProjectEvidenceItem = {
    id: "entry",
    number: 1,
    filename: "服务合同.pdf",
    version_number: 1,
    file_type: "pdf",
    document_id: "doc",
    version_id: "first",
    purpose: "金额 ABC-131",
    locator: "第 3 页",
    missing: "待补盖章页",
    availability: "available",
    updated_at: "revision",
};
const second: ProjectEvidenceItem = {
    ...item,
    id: "second",
    number: 10,
    version_number: 2,
    version_id: "new",
    purpose: "确认付款",
    missing: "",
    locator: "",
    availability: "changed",
};

it("locates a specific number without also matching 10 or digits in a filename", () => {
    for (const query of ["证据１", "#1", " Evidence 1 "]) {
        expect(reviewEvidence([item, second], query, "all").visible).toEqual([item]);
    }
});

it("finds text across a filename, edition and notes and counts overlapping issues", () => {
    const items = [
        item,
        second,
        { ...item, id: "third", number: 12, purpose: " ", availability: "missing" as const },
    ];
    expect(reviewEvidence(items, "服务 Ｖ２ 付款", "incomplete").visible).toEqual([second]);
    expect(reviewEvidence(items, "abc-131 盖章", "missing").visible).toEqual([item]);
    const { groups, visible } = reviewEvidence(items, "", "unavailable");
    expect(groups.all).toHaveLength(3);
    expect(groups.incomplete).toHaveLength(2);
    expect(groups.missing).toHaveLength(2);
    expect(visible.map((entry) => entry.number)).toEqual([10, 12]);
    expect(reviewEvidence(items, "第 3 页", "incomplete").visible).toEqual([items[2]]);
});
