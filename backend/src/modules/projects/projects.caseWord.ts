import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from "docx";
import type { CaseAnalysisReport, CaseAuthority, CaseCitation } from "@mike/contracts";
import { evidenceLink } from "./projects.evidence";

type Report = Omit<CaseAnalysisReport, "word_base64">;
const checkNames = {
  amount: "金额",
  date: "日期",
  law: "法条",
  evidence: "证据引用",
  other: "其他",
};
const eventNames = {
  recorded: "材料记载",
  disputed: "有争议",
  alleged: "当事人陈述",
  uncertain: "待核实",
};

function link(label: string, href: string) {
  return new ExternalHyperlink({
    link: href,
    children: [new TextRun({ text: label, style: "Hyperlink" })],
  });
}

function heading(text: string, major = false) {
  return new Paragraph({
    keepNext: true,
    heading: major ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
    spacing: { before: major ? 300 : 200, after: 100 },
    children: [new TextRun({ text, bold: true, size: major ? 29 : 24, color: "17202B" })],
  });
}

export async function exportCaseReport(projectId: string, report: Report) {
  const full = report.mode === "analysis";
  const title = full ? "案件研判" : "文书本地核对";
  const created = new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Shanghai",
  }).format(new Date(report.created_at));
  const body = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 280 },
      children: [new TextRun({ text: title + "（团队内部）", bold: true, size: 36 })],
    }),
    new Paragraph("生成时间　" + created + "（北京时间）"),
    new Paragraph("法规时点　" + (report.as_of ?? "按资料库当前版本检索")),
  ];
  if (report.draft) {
    const { filename, version_number, visual } = report.draft;
    const version = version_number == null ? "" : " V" + version_number;
    body.push(new Paragraph("复核文书　" + (filename || "粘贴文本") + version));
    if (visual) body.push(new Paragraph("文书含图像，自动引用核对只覆盖可提取的正文。"));
  }
  const originals = new Map(report.sources.map((source) => [source.number, source]));
  const lawIndex = new Map<string, CaseAuthority>();
  function citeLaw(authority: CaseAuthority) {
    const { law, article, source } = authority;
    lawIndex.set(law + article, authority);
    const label = `《${law}》${article}`;
    body.push(
      source
        ? new Paragraph({ children: [link(label, source.url), new TextRun("　" + source.status)] })
        : new Paragraph(label + "　未核到原文，请复核"),
    );
  }
  function citeEvidence(refs: CaseCitation[]) {
    if (!refs.length) body.push(new Paragraph("缺少可定位的入卷证据，请复核。"));
    for (const ref of refs) {
      const item = originals.get(ref.number);
      if (!item) continue;
      const url = new URL(evidenceLink(projectId, item.id));
      if (ref.page) url.searchParams.set("page", String(ref.page));
      const version = item.version_number == null ? "" : " V" + item.version_number;
      const location = ref.page ? " 第" + ref.page + "页" : "";
      const note =
        ref.match === "text"
          ? "　“" + ref.quote + "”"
          : ref.match === "visual"
            ? "　图像内容，请目视核对"
            : "　引文与原文未匹配，请复核";
      body.push(
        new Paragraph({
          children: [link("证据" + ref.number + version + location, url.href), new TextRun(note)],
        }),
      );
    }
  }

  if (full) {
    body.push(heading("案件时间轴", true));
    if (!report.timeline.length) body.push(new Paragraph("没有可列出的事件。"));
    for (const event of report.timeline) {
      const date =
        (event.date ?? "日期不详") + (event.date && !event.date_matched ? "（日期待核）" : "");
      body.push(heading(date + "　" + eventNames[event.status]), new Paragraph(event.fact));
      citeEvidence(event.citations);
    }
    body.push(heading("争议焦点", true));
    if (!report.issues.length) body.push(new Paragraph("材料不足以整理争点。"));
    for (const issue of report.issues) {
      body.push(
        heading(issue.question),
        new Paragraph("主张　" + issue.claim),
        new Paragraph("抗辩　" + issue.defense),
      );
      citeEvidence(issue.citations);
      for (const law of issue.authorities) citeLaw(law);
      for (const gap of issue.gaps) body.push(new Paragraph("待补　" + gap));
      body.push(new Paragraph("下一步　" + issue.next_step));
    }
    if (report.draft) {
      body.push(heading("文书复核", true));
      body.push(
        new Paragraph(
          "模型已检查　" +
            (report.checked.map((kind) => checkNames[kind]).join("、") || "范围待核实"),
        ),
      );
      if (!report.findings.length) body.push(new Paragraph("模型未列出具体问题，仍需人工复核。"));
      for (const finding of report.findings) {
        body.push(heading(checkNames[finding.category] + "　" + finding.problem));
        body.push(
          new Paragraph(finding.passage ? "文书原句　" + finding.passage : "文书原句待定位"),
        );
        body.push(new Paragraph("建议　" + finding.suggestion));
        if (finding.citations.length) citeEvidence(finding.citations);
        for (const law of finding.authorities) citeLaw(law);
      }
    }
  }
  if (report.draft) {
    if (full) body.push(heading("文书本地核对", true));
    if (!report.references.length)
      body.push(new Paragraph("未检出明确引用、可复算的算式或无效日期。"));
    for (const ref of report.references) {
      if (ref.kind === "law") {
        citeLaw(ref.authority);
      } else if (ref.kind === "calculation") {
        body.push(
          new Paragraph(
            ref.literal +
              (ref.matches ? "　算式相符" : "　复算结果 " + ref.expected + " 元，请核对"),
          ),
        );
      } else if (ref.kind === "invalid_date") {
        body.push(new Paragraph(ref.literal + "　日期不存在，请核对"));
      } else {
        const name = "证据" + ref.number;
        body.push(
          ref.status === "filed" && ref.item_id
            ? new Paragraph({
                children: [
                  link(name, evidenceLink(projectId, ref.item_id)),
                  new TextRun(
                    "　" + ref.filename + (ref.version_number ? " V" + ref.version_number : ""),
                  ),
                ],
              })
            : new Paragraph(
                name + (ref.status === "absent" ? "　目录中无此编号" : "　原件异常，请复核"),
              ),
        );
      }
    }
  }
  if (originals.size) {
    body.push(heading("本次读取的入卷原件", true));
    for (const item of originals.values()) {
      const label =
        "证据" +
        item.number +
        "　" +
        item.filename +
        (item.version_number ? " V" + item.version_number : "");
      body.push(
        new Paragraph({
          children: [
            link(label, evidenceLink(projectId, item.id)),
            new TextRun("　" + item.locator),
          ],
        }),
      );
    }
  }
  const matched = [...lawIndex.values()].filter((entry) => entry.source);
  if (matched.length) {
    body.push(heading("法规原文", true));
    for (const { source } of matched) {
      if (!source) continue;
      body.push(
        new Paragraph({
          keepNext: true,
          children: [
            link(source.title, source.url),
            new TextRun("　施行日期 " + (source.effective_at || "待核实")),
          ],
        }),
      );
      for (const line of source.text.split(/\r?\n/)) body.push(new Paragraph(line));
      for (const decision of source.amendments)
        body.push(
          new Paragraph({
            children: [new TextRun("相关决定　"), link(decision.title, decision.url)],
          }),
        );
    }
  }
  return Packer.toBuffer(
    new Document({
      styles: {
        default: {
          document: {
            run: { font: { ascii: "Times New Roman", eastAsia: "宋体" }, size: 22 },
            paragraph: { spacing: { after: 100, line: 330 } },
          },
        },
      },
      sections: [
        {
          properties: { page: { margin: { top: 1134, bottom: 1134, left: 1276, right: 1276 } } },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      children: ["内部复核稿　", PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES],
                      size: 18,
                    }),
                  ],
                }),
              ],
            }),
          },
          children: body,
        },
      ],
    }),
  );
}
