import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { syncNpcLaws } from "./china-npc-publications.mjs";
import { syncCaseBodies, splitCaseText } from "./china-guiding-case-index.mjs";
import {
  searchCasePassages,
  cachedCaseText,
} from "../src/lib/chinaCaseIndex.ts";
const schema = readFileSync(
  new URL("./china-legal-schema.sql", import.meta.url),
  "utf8",
);

test("source updates keep historical editions and recover a temporarily unavailable new text", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  const entry = {
    bbbs: "abc",
    title: "中华人民共和国测试法",
    flxz: "法律",
    gbrq: "2026-11-06",
    sxrq: "2026-11-06",
    sxx: 3,
  };
  const read = async (e) => ({
    articles: [{ number: "1", label: "第一条", text: e.bbbs }],
    hash: e.bbbs,
    history: [],
  });
  const sync = (entries, fn = read) =>
    syncNpcLaws(db, entries, "2026-09-30", "2026-11-29", fn);
  assert.equal((await sync([entry])).added, 1);
  assert.equal((await sync([entry])).added, 0);
  const revised = {
    ...entry,
    bbbs: "def",
    gbrq: "2026-11-23",
    sxrq: "2027-01-01",
    sxx: 4,
  };
  assert.equal(
    (
      await sync([revised], async () => {
        throw Error("unavailable");
      })
    ).failures.length,
    1,
  );
  assert.equal((await sync([revised])).added, 1);
  const rows = db
    .prepare("SELECT id,work_id,status FROM laws ORDER BY id")
    .all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].work_id, rows[1].work_id);
  assert.equal(rows[1].status, "pending_effective");
  assert.equal(
    db.prepare("SELECT text FROM articles WHERE law_id=?").get("npc:abc").text,
    "abc",
  );
  const correction = await syncNpcLaws(
    db,
    [entry],
    "2026-09-30",
    "2027-01-05",
    async (e) => ({
      ...(await read(e)),
      hash: "corrected_hash",
      articles: [{ number: "1", label: "第一条", text: "corrected wording" }],
    }),
  );
  assert.equal(correction.added, 1);
  assert.equal(
    db.prepare("SELECT text FROM articles WHERE law_id=?").get("npc:abc").text,
    "abc",
  );
  assert.equal(
    db.prepare("SELECT status FROM laws WHERE id=?").get("npc:abc").status,
    "corrected",
  );
  db.close();
});

test("a question retrieves a passage from the indexed holding and a failed recheck preserves its verified body", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  const item = {
    id: "1",
    title: "指导案例1号：甲诉乙劳动合同纠纷案",
    url: "https://www.court.gov.cn/fabu/xiangqing/1.html",
    date: "2020-01-01",
  };
  db.prepare("INSERT INTO cases VALUES (?,?,?,?)").run(
    item.id,
    item.title,
    item.date,
    item.url,
  );
  const body =
    "指导案例1号\n裁判要点\n应当以用人单位向劳动者发出的解除通知的内容为认定依据。\n裁判理由\n本案双方已经解除劳动合同。";
  await syncCaseBodies(db, [item], "2026-01-01", async () => ({
    body,
    sections: splitCaseText(body),
  }));
  const [hit] = searchCasePassages(
    db,
    "单位解除劳动合同后，能在诉讼中补充解除理由吗？",
  );
  assert.equal(hit.item.id, "1");
  assert.equal(hit.section, "裁判要点");
  assert.ok(body.includes(hit.excerpt));
  const retry = await syncCaseBodies(db, [item], "2026-11-01", async () => {
    throw Error("unavailable");
  });
  assert.equal(retry.failures.length, 1);
  assert.equal(cachedCaseText(db, "1", item.url), body);
  db.close();
});


test('a decision on several laws indexes their printed titles without rewriting their provisions',async()=>{
  const db=new DatabaseSync(':memory:');db.exec(schema);
  const item={bbbs:'123',title:'关于修改多部法律的决定',flxz:'修改、废止的决定',gbrq:'2026-11-06',sxrq:'2026-11-07',sxx:null};
  const text='一、对《甲法》作出修改\n二、对《乙法》作出修改';
  await syncNpcLaws(db,[item],'2026-09-30','2026-11-29',async()=>({history:[],hash:'hash123',articles:[{number:'preamble',label:'',text}]}));
  assert.deepEqual(db.prepare('SELECT law_title FROM npc_decision_mentions ORDER BY rowid').all().map(r=>r.law_title),['甲法','乙法']);
  assert.equal(db.prepare('SELECT text FROM articles').get().text,text);db.close();
});
