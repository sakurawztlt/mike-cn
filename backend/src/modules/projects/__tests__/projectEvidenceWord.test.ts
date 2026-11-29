import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { exportEvidenceWord } from "../projects.evidenceWord";
const item: ProjectEvidenceItem = {
  id: "entry",
  number: 7,
  document_id: "copy",
  version_id: "pinned",
  version_number: 1,
  filename: "合同&附件.pdf",
  file_type: "pdf",
  availability: "available",
  locator: "第3页",
  purpose: "约定费用",
  missing: "内部待核的具体材料",
  updated_at: "2026-11-29",
};
describe("evidence Word editions", () => {
  it.each([true, false])(
    "retains evidence numbers and discloses private links/notes only to the team: %s",
    async (team) => {
      const file = await JSZip.loadAsync(
        await exportEvidenceWord("project", [item], team),
      );
      const body = await file.file("word/document.xml")!.async("string");
      const relationships = await file
        .file("word/_rels/document.xml.rels")!
        .async("string");
      expect(body).toContain("证据7");
      expect(body).toContain("第3页");
      expect(body).toContain("V1");
      expect(body).toContain("合同&amp;附件.pdf");
      expect(body.includes(item.missing)).toBe(team);
      expect(
        relationships.includes("/projects/project/evidence?item=entry"),
      ).toBe(team);
    },
  );
});
