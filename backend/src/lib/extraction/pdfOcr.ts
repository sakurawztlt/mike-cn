import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const PAGE_LIMIT = 40;
const OCR_BUDGET_MS = 95_000;
const CJK_SPACES = /(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu;

/** This runs in the isolated extractor, with no network or provider configured. */
export async function recognizeScannedPdfPages(original: ArrayBuffer, pages: number[]) {
  const work = await mkdtemp(join(tmpdir(), "mike-pdf-ocr-"));
  const source = join(work, "source.pdf");
  const stopAt = Date.now() + OCR_BUDGET_MS;
  const excerpts: string[] = [];
  try {
    await writeFile(source, new Uint8Array(original), { mode: 0o600 });
    for (const number of pages.slice(0, PAGE_LIMIT)) {
      const budget = stopAt - Date.now();
      if (budget < 2_000) break;
      const output = join(work, `page-${number}`);
      try {
        const page = String(number);
        await run("pdftoppm", ["-f", page, "-l", page, "-scale-to", "2400", "-gray", "-png", "-singlefile", source, output], {
          timeout: Math.min(budget, 10_000), maxBuffer: 256 * 1024, killSignal: "SIGKILL",
        });
        const remaining = stopAt - Date.now();
        if (remaining <= 0) break;
        const { stdout } = await run("tesseract", [output + ".png", "stdout", "-l", "chi_sim+eng", "--psm", "6"], {
          timeout: Math.min(remaining, 13_000), maxBuffer: 256 * 1024, killSignal: "SIGKILL",
          env: { ...process.env, OMP_THREAD_LIMIT: "1" },
        });
        const text = stdout.replace(CJK_SPACES, "$1").trim();
        if (text) excerpts.push(`[Page ${number} OCR]\n${text}`);
      } catch (error) {
        // Missing tools mean this installation has no local OCR. A bad page
        // still leaves any successful pages and native text searchable.
        if ((error as NodeJS.ErrnoException).code === "ENOENT") break;
      } finally {
        await rm(output + ".png", { force: true });
      }
    }
    return { text: excerpts.join("\n\n"), missingPages: pages.length - excerpts.length };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
