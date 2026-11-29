import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { convert } from "html-to-text";
import { parseHTML } from "linkedom";
import { caseWords } from "../src/lib/chinaCaseIndex.ts";

const headings =
  /^(关键词|裁判要点|执行实施要点|基本案情|裁判结果|执行结果|裁判理由|执行理由|相关法条|生效裁判审判人员)[：:　\s]*(.*)$/u;
const numbered = /指导(?:性)?案例\s*(?:第\s*)?(\d+)\s*号/u;
const reprint =
  "https://xcxfy.hbfy.gov.cn/upload/file/20180307/6365600900432411979655274.pdf";

export function splitCaseText(body) {
  const sections = [];
  let part = { heading: "正文", text: "" };
  for (const line of body
    .split(/\n+/u)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const match = headings.exec(line);
    if (match) {
      if (part.text) sections.push(part);
      part = { heading: match[1], text: match[2].trim() };
    } else part.text += (part.text ? "\n" : "") + line;
  }
  if (part.text) sections.push(part);
  return sections;
}

async function readCase(item) {
  const url = new URL(item.url);
  const pdf = item.id === "reprint-45" && item.url === reprint;
  if (
    !pdf &&
    (url.origin !== "https://www.court.gov.cn" ||
      !/^\/(fabu|shenpan|zixun)\/xiangqing\/\d+\.html$/.test(url.pathname) ||
      !url.pathname.endsWith("/" + item.id + ".html"))
  )
    throw Error("Unexpected case source");
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok)
    throw Error("Official case returned HTTP " + response.status);
  let body;
  if (pdf) {
    const data = Buffer.from(await response.arrayBuffer());
    const read = spawnSync("pdftotext", ["-layout", "-", "-"], {
      input: data,
      encoding: "utf8",
      timeout: 20000,
      maxBuffer: 8 * 1024 * 1024,
    });
    body =
      /^\s*指导案例\s*45\s*号[^\S\n]*$([\s\S]+?)^\s*指导案例\s*46\s*号[^\S\n]*$/mu
        .exec(read.stdout ?? "")?.[0]
        ?.replace(/\s*指导案例\s*46\s*号\s*$/u, "");
  } else {
    const doc = parseHTML(await response.text()).document;
    const main = doc.querySelector(".txt_txt");
    if (main)
      body = convert(main.innerHTML, {
        wordwrap: false,
        selectors: [
          { selector: "a", options: { ignoreHref: true } },
          { selector: "img", format: "skip" },
        ],
      });
  }
  const expected = numbered.exec(item.title)?.[1];
  if (
    !body ||
    !expected ||
    numbered.exec(body.normalize("NFKC").slice(0, 500))?.[1] !== expected
  )
    throw Error("Case number could not be verified");
  const sections = splitCaseText(body);
  if (
    !sections.some((x) => ["裁判要点", "执行实施要点"].includes(x.heading)) ||
    !sections.some((x) => x.heading === "裁判理由" || x.heading === "基本案情")
  )
    throw Error("Case sections could not be verified");
  return { body, sections };
}

export async function syncCaseBodies(db, cases, checkedAt, read = readCase) {
  db.exec(`CREATE TABLE IF NOT EXISTS guiding_case_text(case_id TEXT UNIQUE NOT NULL,source_url TEXT NOT NULL,body TEXT NOT NULL,sections TEXT NOT NULL,hash TEXT NOT NULL,checked_at TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS guiding_case_search USING fts5(title, points, reasons, facts, tokenize='unicode61');`);
  const existing = db.prepare(
    "SELECT rowid,hash,checked_at,source_url FROM guiding_case_text WHERE case_id=?",
  );
  const store = db.prepare(
    "INSERT INTO guiding_case_text(case_id,source_url,body,sections,hash,checked_at) VALUES (?,?,?,?,?,?) ON CONFLICT(case_id) DO UPDATE SET source_url=excluded.source_url,body=excluded.body,sections=excluded.sections,hash=excluded.hash,checked_at=excluded.checked_at RETURNING rowid",
  );
  const addIndex = db.prepare(
    "INSERT INTO guiding_case_search(rowid,title,points,reasons,facts) VALUES (?,?,?,?,?)",
  );
  const entries = cases.filter((item) => numbered.test(item.title));
  const stale = Date.parse(checkedAt) - 30 * 86400000;
  const queue = entries.filter((item) => {
    const prev = existing.get(item.id);
    return (
      !prev ||
      prev.source_url !== item.url ||
      Date.parse(prev.checked_at) < stale
    );
  });
  let i = 0,
    updated = 0;
  const failures = [];
  async function worker() {
    while (i < queue.length) {
      const item = queue[i++];
      let text;
      try {
        text = await read(item);
      } catch (error) {
        failures.push({ id: item.id, detail: error.message.slice(0, 100) });
        continue;
      }
      const hash = createHash("sha256").update(text.body).digest("hex");
      const before = existing.get(item.id);
      if (before?.hash === hash && before.source_url === item.url) {
        db.prepare(
          "UPDATE guiding_case_text SET checked_at=? WHERE rowid=?",
        ).run(checkedAt, before.rowid);
        continue;
      }
      const result = store.get(
        item.id,
        item.url,
        text.body,
        JSON.stringify(text.sections),
        hash,
        checkedAt,
      );
      if (before)
        db.prepare("DELETE FROM guiding_case_search WHERE rowid=?").run(
          before.rowid,
        );
      const group = (included) =>
        caseWords(
          text.sections
            .filter((x) => included.includes(x.heading))
            .map((x) => x.text)
            .join("\n"),
        ).join(" ");
      addIndex.run(
        result.rowid,
        caseWords(item.title).join(" "),
        group(["关键词", "裁判要点", "执行实施要点"]),
        group(["裁判理由", "执行理由", "相关法条"]),
        group(["基本案情", "裁判结果", "执行结果", "正文"]),
      );
      updated++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 3) }, worker));
  const indexed = entries.filter(
    (item) => existing.get(item.id)?.source_url === item.url,
  ).length;
  return { indexed, total: entries.length, updated, failures };
}
