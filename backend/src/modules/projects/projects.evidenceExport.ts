import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import JSZip from "jszip";
import type { ProjectEvidenceExport, ProjectEvidenceItem } from "@mike/contracts";
import { mapWithConcurrency } from "../../lib/concurrency";
import { headFile, openFileStream } from "../../lib/storage";
import { uniqueArchiveFilename, zipExportLimitDetail } from "../../lib/zipExport";
import { type EvidenceActor, loadEvidenceEntries } from "./projects.evidence";
import { exportEvidenceWord } from "./projects.evidenceWord";
import type { Db } from "./projects.shared";

type Original = {
  item: ProjectEvidenceItem;
  path: string;
  hash: string | null | undefined;
  size: number;
};

function originalFilename(item: ProjectEvidenceItem) {
  const version = item.version_number == null ? "" : "_V" + item.version_number;
  const name = item.filename.replace(/[:*?"<>|]/g, "_").replace(/[. ]+$/, "");
  const prefix = "证据" + item.number + version + "_";
  // Leave room for the evidence number when extracting long CJK filenames.
  const extension = name.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? "";
  const stem = name.slice(0, name.length - extension.length);
  let remaining = 240 - Buffer.byteLength(prefix + extension);
  let shortened = "";
  for (const char of stem) {
    remaining -= Buffer.byteLength(char);
    if (remaining < 0) break;
    shortened += char;
  }
  return prefix + shortened + extension;
}

async function* readOriginal(file: Original, signal: AbortSignal) {
  const source = await openFileStream(file.path, { signal });
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    if (size > file.size) throw new Error("Evidence length changed during download");
    hash.update(chunk);
    yield chunk;
  }
  if (size !== file.size || (file.hash && hash.digest("hex") !== file.hash))
    throw new Error("Evidence integrity check failed");
}

function evidenceArchive(name: string, word: Buffer, originals: Original[]) {
  const zip = new JSZip();
  zip.file(name, word);
  const used = new Set<string>();
  const controller = new AbortController();
  const streams = originals.map((file) => {
    const stream = Readable.from(readOriginal(file, controller.signal));
    zip.file(uniqueArchiveFilename(originalFilename(file.item), used), stream);
    return stream;
  });
  return {
    kind: "zip" as const,
    stream: zip.generateNodeStream({
      type: "nodebuffer",
      streamFiles: true,
      compression: "STORE",
    }) as Readable,
    dispose() {
      controller.abort();
      for (const stream of streams) stream.destroy();
    },
  };
}

function failure(status: number, detail: string) {
  return { ok: false as const, status, detail };
}

export async function prepareEvidenceExport(
  db: Db,
  actor: EvidenceActor,
  selection:
    | ProjectEvidenceExport
    | { audience: ProjectEvidenceExport["audience"]; items: undefined },
) {
  const reviewed = selection.items;
  const includeOriginals = reviewed && selection.include_originals;
  if (includeOriginals) {
    const limit = zipExportLimitDetail(reviewed.length, 0);
    if (limit) return failure(413, limit);
  }

  const result = await loadEvidenceEntries(db, actor);
  if (!result.ok) return result;
  let entries = result.entries;
  if (reviewed) {
    // A pinned file can disappear without changing the note revision.
    // A stale selection never falls back to a whole-directory download.
    const byId = new Map(reviewed.map((item) => [item.id, item]));
    if (!reviewed.length || byId.size !== reviewed.length)
      return failure(422, "Select one or more distinct evidence entries.");
    entries = entries.filter(({ item }) => {
      const expected = byId.get(item.id);
      return (
        expected?.updated_at === item.updated_at && expected.availability === item.availability
      );
    });
    if (entries.length !== reviewed.length)
      return failure(409, "The selected evidence changed. Review the directory again.");
  }

  const originals: Original[] = [];
  if (includeOriginals) {
    const files = await mapWithConcurrency(entries, 5, async ({ item, storagePath, hash }) => {
      if (item.availability !== "available" || !storagePath) return null;
      const metadata = await headFile(storagePath);
      return metadata ? { item, path: storagePath, size: metadata.size, hash } : null;
    });
    for (const file of files) {
      if (!file)
        return failure(
          422,
          "An original is unavailable. Check the selection or download Word only.",
        );
      originals.push(file);
    }
    const limit = zipExportLimitDetail(
      originals.length,
      originals.reduce((sum, file) => sum + file.size, 0),
    );
    if (limit) return failure(413, limit);
  }

  const team = selection.audience === "team";
  const word = await exportEvidenceWord(
    actor.projectId,
    entries.map(({ item }) => item),
    team,
  );
  const name = team ? "证据目录（团队版）.docx" : "证据目录（对外版）.docx";
  if (includeOriginals) {
    return {
      ok: true as const,
      name: team ? "证据材料（团队版）.zip" : "证据材料（对外版）.zip",
      ...evidenceArchive(name, word, originals),
    };
  }
  return { ok: true as const, kind: "word" as const, name, word };
}
