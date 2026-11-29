import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import mammoth from "mammoth";
import { numberedLawParagraphs } from "./china-legal-publications.mjs";

const origin = "https://flk.npc.gov.cn";
const isoDate = /^\d{4}-\d{2}-\d{2}$/u;
const officialStatus = {
  1: "repealed",
  2: "amended",
  3: "current",
  4: "pending_effective",
};

async function json(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(origin + path, {
        ...options,
        redirect: "error",
        signal: AbortSignal.timeout(25000),
      });
      if (response.ok) {
        const value = await response.json();
        if (Number(value.code) !== 200)
          throw Error("NPC catalogue did not confirm success");
        return value;
      }
      throw Error("HTTP " + response.status);
    } catch (error) {
      if (attempt >= 2 || (response && response.status < 500))
        throw Error("NPC " + path.split("?")[0] + ": " + error.message);
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}

/** Enumerating the publication catalogue also detects late additions dated before the last run. */
export async function fetchNpcCatalogue() {
  const enumData = (await json("/law-search/search/enumData")).data;
  const category = enumData?.flfgfl?.children?.find(
    (node) => node.name === "法律",
  );
  if (!category?.codeIdList?.includes(101))
    throw Error("National law catalogue classification changed");
  const ids = new Map();
  let total;
  for (let page = 1; page <= 100; page++) {
    const body = {
      searchRange: 1,
      searchType: 2,
      sxrq: [],
      gbrq: [],
      sxx: [],
      gbrqYear: [],
      flfgCodeId: category.codeIdList,
      zdjgCodeId: [],
      searchContent: "",
      orderByParam: { order: "-1", sort: "" },
      pageNum: page,
      pageSize: 100,
    };
    const result = await json("/law-search/search/list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (
      !Array.isArray(result.rows) ||
      !Number.isSafeInteger(result.total) ||
      result.total < 1 ||
      (total !== undefined && result.total !== total)
    )
      throw Error("Incomplete national law catalogue");
    total = result.total;
    for (const row of result.rows) {
      if (
        !/^[\da-z-]{1,100}$/i.test(row.bbbs) ||
        !row.title?.trim() ||
        (row.gbrq != null && !isoDate.test(row.gbrq)) ||
        ids.has(row.bbbs)
      )
        throw Error("Invalid or duplicated national law edition");
      ids.set(row.bbbs, row);
    }
    if (ids.size === total) return [...ids.values()];
    if (!result.rows.length) break;
  }
  throw Error("National law catalogue pagination incomplete");
}

async function readNpcPublication(entry) {
  const info = (
    await json(
      "/law-search/search/flfgDetails?" +
        new URLSearchParams({ bbbs: entry.bbbs }),
    )
  ).data;
  if (
    info?.bbbs !== entry.bbbs ||
    info.title !== entry.title ||
    info.gbrq !== entry.gbrq
  )
    throw Error("NPC edition metadata mismatch");
  const word = info.ossFile?.ossWordPath;
  const format =
    typeof word === "string" && /\.docx$/iu.test(word) ? "docx" : "pdf";
  const sourcePath = format === "docx" ? word : info.ossFile?.ossPdfPath;
  if (!sourcePath)
    throw Error("No publicly downloadable supported original for this edition");
  const file = (
    await json(
      "/law-search/download/pc?" +
        new URLSearchParams({ format, bbbs: entry.bbbs }),
    )
  ).data;
  const url = new URL(file.url);
  if (
    url.protocol !== "https:" ||
    ![
      "flkoss.obs-bj2.cucloud.cn",
      "wb.flk.npc.gov.cn",
      "flk.npc.gov.cn",
    ].includes(url.hostname) ||
    url.pathname !== "/" + sourcePath.replace(/^\/+/, "")
  )
    throw Error("Unexpected official document location");
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok || !response.body)
    throw Error("Official document download failed");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 40 * 1024 * 1024)
      throw Error("Official document exceeds the supported size");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  let source;
  if (format === "docx")
    source = (await mammoth.extractRawText({ buffer: bytes })).value;
  else {
    const pdf = spawnSync("pdftotext", ["-layout", "-", "-"], {
      input: bytes,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (pdf.status !== 0 || !pdf.stdout?.trim())
      throw Error("No verifiable text layer in the official PDF");
    source = pdf.stdout;
  }
  const compact = (s) => s.normalize("NFKC").replace(/\s/gu, "");
  if (!compact(source.slice(0, 800)).includes(compact(entry.title)))
    throw Error("Title missing from the official publication");
  const paragraphs = source
    .split(/\r?\n/u)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length < 2) throw Error("Empty national law publication");
  const articles = numberedLawParagraphs(paragraphs);
  if (entry.flxz === "法律" && !articles.some((x) => x.number === "1"))
    throw Error("Official text lacks numbered articles");
  return {
    articles,
    hash: createHash("sha256").update(source).digest("hex"),
    history: Array.isArray(info.lsyg) ? info.lsyg : [],
  };
}

export async function syncNpcLaws(
  db,
  entries,
  since,
  checkedAt,
  read = readNpcPublication,
) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS npc_catalogue(bulletin_id TEXT PRIMARY KEY,metadata TEXT NOT NULL,law_id TEXT,hash TEXT,text_checked_at TEXT)",
  );
  if (
    !db
      .prepare("PRAGMA table_info(npc_catalogue)")
      .all()
      .some((c) => c.name === "text_checked_at")
  )
    db.exec("ALTER TABLE npc_catalogue ADD COLUMN text_checked_at TEXT");
  const recheckBefore = Date.parse(checkedAt) - 30 * 86400000;
  const initial = !db.prepare("SELECT 1 FROM npc_catalogue LIMIT 1").get();
  const known = db.prepare("SELECT * FROM npc_catalogue WHERE bulletin_id=?");
  const save = db.prepare(
    "INSERT OR REPLACE INTO npc_catalogue(bulletin_id,metadata,law_id,hash,text_checked_at) VALUES (?,?,?,?,?)",
  );
  const findLaw = db.prepare("SELECT id,work_id FROM laws WHERE id=?");
  const sameWork = db.prepare(
    "SELECT work_id FROM laws WHERE title=? ORDER BY effective_at DESC LIMIT 1",
  );
  const setStatus = db.prepare(
    "UPDATE laws SET status=?,source_checked_at=? WHERE id=?",
  );
  const insert = db.prepare(
    "INSERT INTO laws VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const addName = db.prepare("INSERT OR IGNORE INTO law_names VALUES (?,?)");
  const addArticle = db.prepare("INSERT INTO articles VALUES (?,?,?,?,?)");
  const errors = [];
  let added = 0;
  for (const entry of entries) {
    const key = entry.bbbs,
      prior = known.get(key),
      base = findLaw.get(key);
    const metadata = JSON.stringify([
      entry.title,
      entry.gbrq,
      entry.sxrq,
      entry.sxx,
      entry.flxz,
    ]);
    const status = officialStatus[entry.sxx] ?? "unknown";
    // Pre-snapshot entries already catalogued at bootstrap retain their existing edition IDs.
    // A subsequently discovered old-dated publication still gets a full import.
    const priorBaseline =
      (initial ||
        (prior && prior.law_id === null && prior.metadata === metadata)) &&
      (!entry.gbrq || entry.gbrq < since);
    if (priorBaseline && !prior?.hash) {
      if (base && entry.sxx != null) setStatus.run(status, checkedAt, base.id);
      save.run(key, metadata, base?.id ?? null, null, null);
      continue;
    }
    if (
      prior?.law_id &&
      metadata === prior.metadata &&
      (prior.hash === null ||
        Date.parse(prior.text_checked_at ?? "1970-01-01") > recheckBefore)
    ) {
      if (entry.sxx != null) setStatus.run(status, checkedAt, prior.law_id);
      continue;
    }
    let work;
    try {
      work = await read(entry);
    } catch (e) {
      errors.push({ id: key, detail: e.message.slice(0, 120) });
      continue;
    }
    let id = prior?.hash ? prior.law_id : null;
    const isCorrection = prior?.hash && prior.hash !== work.hash;
    if (isCorrection) {
      setStatus.run("corrected", checkedAt, prior.law_id);
      id = null;
    }
    if (!id) {
      id = "npc:" + key + (isCorrection ? ":" + work.hash.slice(0, 16) : "");
      const history = work.history
        .map(
          (x) =>
            findLaw.get(x.bbbs) ?? findLaw.get(known.get(x.bbbs)?.law_id ?? ""),
        )
        .find(Boolean);
      const workId =
        history?.work_id ??
        base?.work_id ??
        (entry.flxz === "法律" ? sameWork.get(entry.title)?.work_id : null) ??
        "npc-work:" + key;
      const url =
        origin +
        "/detail?" +
        new URLSearchParams({ title: entry.title, id: key });
      if (!findLaw.get(id)) {
        insert.run(
          id,
          workId,
          entry.title,
          entry.flxz,
          entry.zdjgName ?? null,
          null,
          entry.gbrq,
          isoDate.test(entry.sxrq) ? entry.sxrq : null,
          null,
          status,
          url,
          checkedAt,
          work.hash,
        );
        addName.run(entry.title.normalize("NFKC"), id);
        addName.run(
          entry.title.replace(/^中华人民共和国/u, "").normalize("NFKC"),
          id,
        );
        work.articles.forEach((a, i) =>
          addArticle.run(id, a.number, a.label, a.text, i),
        );
        added++;
      }
    }
    setStatus.run(status, checkedAt, id);
    save.run(key, metadata, id, work.hash, checkedAt);
  }
  // Index exact book-title references. A mention is a lead to read the decision,
  // not a machine determination that every article or the entire law was repealed.
  db.exec(`CREATE TABLE IF NOT EXISTS npc_decision_mentions(law_title TEXT NOT NULL,decision_id TEXT NOT NULL,PRIMARY KEY(law_title,decision_id)); DELETE FROM npc_decision_mentions`);
  const mention=db.prepare('INSERT OR IGNORE INTO npc_decision_mentions VALUES (?,?)');
  const decisions=db.prepare(`SELECT l.id,l.title,a.text FROM laws l JOIN articles a ON a.law_id=l.id WHERE l.id>='npc:' AND l.id<'npc;' AND l.level='修改、废止的决定' AND l.status<>'corrected'`);
  for(const row of decisions.iterate()){
    for(const match of (row.title+'\n'+row.text).matchAll(/《([^《》\r\n]{1,200})》/gu)) mention.run(match[1].trim().normalize('NFKC'),row.id);
  }
  return { added, checked: entries.length, failures: errors };
}
