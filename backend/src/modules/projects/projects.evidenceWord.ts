import {
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { evidenceLink } from "./projects.evidence";

export function exportEvidenceWord(
  projectId: string,
  items: ProjectEvidenceItem[],
  team: boolean,
) {
  const children: Paragraph[] = [
    new Paragraph({ text: "证据目录", heading: HeadingLevel.TITLE }),
  ];
  for (const item of items) {
    const label = `证据${item.number}　${item.filename}${item.version_number ? `（V${item.version_number}）` : ""}`;
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children:
          team && item.availability === "available"
            ? [
                new ExternalHyperlink({
                  link: evidenceLink(projectId, item.id),
                  children: [new TextRun({ text: label, style: "Hyperlink" })],
                }),
              ]
            : [new TextRun(label)],
      }),
    );
    children.push(
      new Paragraph(`页码或位置：${item.locator || "待标注"}`),
      new Paragraph(`证明事项：${item.purpose || "待标注"}`),
    );
    if (item.availability !== "available")
      children.push(new Paragraph("材料状态：入卷版本需复核"));
    if (team && item.missing)
      children.push(new Paragraph(`待补材料：${item.missing}`));
  }
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}
