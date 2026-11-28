import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = new URL(process.argv[2]).origin;
if (!origin.startsWith("https://")) throw new Error("Use the deployment's HTTPS origin");
const { email, password, model } = JSON.parse(await readFile("/dev/stdin", "utf8"));
assert(email && password, "Pass synthetic test account credentials as JSON on stdin");
const scratch = await mkdtemp(join(tmpdir(), "mike-cn-check-"));
const cookie = join(scratch, "session");

function api(method, path, payload, stream = false) {
  const args = ["-sS", "--proto", "=https", "--max-time", stream ? "115" : "25", "-X", method,
    "-b", cookie, "-c", cookie, "-H", "Origin: " + origin,
    "-H", stream ? "Accept: text/event-stream" : "Accept: application/json",
    "-w", "\n%{http_code}", `${origin}/api/${path}`];
  if (payload !== undefined) args.push("-H", "Content-Type: application/json", "--data-binary", "@-");
  const result = spawnSync("curl", args, {
    encoding: "utf8", input: payload === undefined ? undefined : JSON.stringify(payload), maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`${method} ${path.split("/")[0]} transport failed`);
  const cut = result.stdout.lastIndexOf("\n");
  const response = result.stdout.slice(0, cut);
  const code = Number(result.stdout.slice(cut + 1));
  if (code < 200 || code >= 300) throw new Error(`${method} ${path.split("/")[0]} returned HTTP ${code}`);
  return stream ? response : response ? JSON.parse(response) : null;
}

const scenarios = [
  {
    name: "contract-penalty",
    search: { kind: "law", law: "民法典", article: "585", as_of: "2025-01-15" },
    prompt: "2025年1月15日发生的买卖合同违约，约定的违约金过分高于实际损失。核对《民法典》第585条后简述法院能否调整、需要谁提出请求，并引用原文。",
    answer: /违约金[\s\S]*(?:减少|调低|调减)|(?:减少|调低|调减)[\s\S]*违约金/,
    quote: /过分高于造成的损失|适当减少/,
  },
  {
    name: "historical-company-law",
    search: { kind: "law", law: "公司法", article: "47", as_of: "2022-01-01" },
    prompt: "分别核对2022年1月1日时适用的《公司法》第47条。只回答当时该条如何规定董事会会议的召集和主持，并引用该日期对应版本的原文。",
    answer: /董事长/,
    quote: /董事长召集和主持/,
  },
  {
    name: "employment-probation",
    search: { kind: "law", law: "劳动合同法", article: "39", as_of: "2025-02-01" },
    prompt: "2025年2月，单位在试用期内能否仅凭「不合适」解除劳动合同？请核对《劳动合同法》第39条第一项，说明用人单位应证明的条件，并引用该项原文。",
    answer: /录用条件/,
    quote: /试用期间被证明不符合录用条件/,
  },
  {
    name: "early-guiding-case",
    search: { kind: "case", query: "指导案例1号" },
    prompt: "查最高人民法院指导案例1号。简述经由其他正当途径获得同一房源信息时，买方是否当然构成跳单违约。引用该案裁判要点的原文并给出官方出处。",
    answer: /违约|中介/,
    quote: /不构成违约|正当途径|中介公司/,
  },
];

function dataFrames(stream) {
  const data = stream.split("\n").flatMap((line) => line.startsWith("data:") ? [line.slice(5).trim()] : []);
  assert(data.includes("[DONE]"), "Chat stream did not finish");
  return data.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
}

let signedIn = false;
try {
  api("POST", "auth/login", { email, password });
  signedIn = true;
  let failed = 0;
  for (const test of scenarios) {
    let chatId;
    try {
      const params = new URLSearchParams(test.search);
      const hit = api("GET", "documents/china-legal/search?" + params).hits[0];
      assert(hit, "Expected official source was not indexed");
      const source = api("GET", "documents/" + encodeURIComponent(hit.source_id));
      const sourceText = source.subdocuments.map((item) => item.text ?? "").join("\n");
      const sourceLink = source.actions.some((item) => item.type === "link" && item.url === hit.url);
      chatId = api("POST", "chat/create", {}).id;
      const events = dataFrames(api("POST", "chat", {
        chat_id: chatId, ...(model && { model }),
        messages: [{ role: "user", content: test.prompt }],
      }, true));
      const result = api("GET", "chat/" + chatId).messages.findLast((item) => item.role === "assistant");
      const answer = (result?.content ?? []).filter((item) => item.type === "content").map((item) => item.text).join("");
      const finalCitations = events.findLast((item) => item.type === "citations" && item.status === "final")?.citations ?? [];
      const citationMatched = finalCitations.some((citation) => {
        if (citation.document?.document_id !== hit.source_id || !citation.verified) return false;
        return (citation.quotes ?? []).some(({ quote }) => typeof quote === "string"
          && sourceText.includes(quote) && test.quote.test(quote));
      });
      const report = { scenario: test.name, answer: test.answer.test(answer), citationMatched, sourceLink,
        stream: !events.some((item) => item.type === "error") };
      console.log(JSON.stringify(report));
      if (!Object.values(report).every(Boolean)) failed++;
    } catch (error) {
      failed++;
      console.log(JSON.stringify({ scenario: test.name, failed: true,
        reason: error instanceof Error ? error.message : "Unknown failure" }));
    } finally {
      if (chatId) api("DELETE", "chat/" + chatId);
    }
  }
  if (failed) process.exitCode = 1;
} finally {
  try { if (signedIn) api("POST", "auth/logout", { scope: "local" }); }
  finally { await rm(scratch, { recursive: true, force: true }); }
}
