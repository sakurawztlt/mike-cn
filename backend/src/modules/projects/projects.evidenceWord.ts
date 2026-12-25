import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { evidenceLink } from "./projects.evidence";

// A4 portrait, 20 mm side margins. Keep the number and locator in their
// own columns even when a filename or an annotation spans several lines.
const columnWidths = [1120, 3000, 1960, 3558];

function cell(text: string, header = false) {
  return new TableCell({
    shading: header ? { fill: "F2F2F2" } : undefined,
    children: text
      .split(/\r?\n/)
      .map((line) => new Paragraph({ children: [new TextRun({ text: line, bold: header })] })),
  });
}

function evidenceRow(projectId: string, item: ProjectEvidenceItem, team: boolean) {
  const edition = item.version_number != null ? `（V${item.version_number}）` : "";
  const label = item.filename + edition;
  const linked = team && item.availability === "available";
  const name = new Paragraph({
    children: linked
      ? [
          new ExternalHyperlink({
            link: evidenceLink(projectId, item.id),
            children: [new TextRun({ text: label, style: "Hyperlink" })],
          }),
        ]
      : [new TextRun(label)],
  });
  const material = [name];
  if (item.availability !== "available") material.push(new Paragraph("材料状态：入卷版本需复核"));
  const purpose = [item.purpose || "待标注"];
  if (team && item.missing) purpose.push(`待补材料：${item.missing}`);
  return new TableRow({
    cantSplit: true,
    children: [
      cell(`证据${item.number}`),
      new TableCell({ children: material }),
      cell(item.locator || "待标注"),
      cell(purpose.join("\n")),
    ],
  });
}

export function exportEvidenceWord(projectId: string, items: ProjectEvidenceItem[], team: boolean) {
  const title = new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 320 },
    children: [
      new TextRun({
        text: team ? "证据目录（团队内部）" : "证据目录",
        bold: true,
        size: 36,
      }),
    ],
  });
  const table = new Table({
    layout: TableLayoutType.FIXED,
    columnWidths,
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: { top: 100, bottom: 100, left: 110, right: 110 },
    rows: [
      new TableRow({
        tableHeader: true,
        children: [
          "编号",
          "证据名称及版本",
          "页码或位置",
          team ? "证明事项及待补材料" : "证明事项",
        ].map((label) => cell(label, true)),
      }),
      ...items.map((item) => evidenceRow(projectId, item, team)),
    ],
  });
  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            children: [
              team ? "团队内部　" : "",
              "第 ",
              PageNumber.CURRENT,
              " 页 / 共 ",
              PageNumber.TOTAL_PAGES,
              " 页",
            ],
            size: 18,
          }),
        ],
      }),
    ],
  });
  return Packer.toBuffer(
    new Document({
      styles: {
        default: {
          document: {
            run: { font: { ascii: "Times New Roman", eastAsia: "宋体" }, size: 22 },
            paragraph: { spacing: { after: 40, line: 315 } },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 },
              margin: { top: 1134, bottom: 1134, left: 1134, right: 1134, footer: 567 },
            },
          },
          footers: { default: footer },
          children: [title, table],
        },
      ],
    }),
  );
}
