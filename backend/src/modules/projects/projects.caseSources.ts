import type { CaseAnalysisRequest, CaseSource } from "@mike/contracts";
import { documentSuffix, rasterDocumentContentType } from "../../lib/documentTypes";
import { contentSha256 } from "../../lib/documentVersions";
import { withExtractionRequest } from "../../lib/extraction/isolated";
import type { LlmToolMedia } from "../../lib/llm";
import { supportsNativePdfInput } from "../../lib/llm/registry";
import { failure, ok, type ServiceResult } from "../../lib/serviceResult";
import {
  downloadWithinLimit,
  readVisualEvidence,
  type VisualReadBudget,
} from "../../lib/visualEvidence";
import type { Db } from "./projects.shared";
import type { EvidenceEntry } from "./projects.evidence";

type DraftFile = Extract<CaseAnalysisRequest["draft"], { kind: "file" }>;
export type CaseFile = {
  path: string;
  fileType: string;
  hash: string | null;
  filename: string;
  version: number | null;
  savedAt?: string;
};

export type Material = {
  text: string;
  pageStarts?: number[];
  media?: LlmToolMedia;
  incomplete?: boolean;
};

export type ReadEvidence = { source: CaseSource; material: Material };

export async function loadCaseDraft(
  db: Db,
  projectId: string,
  draft: DraftFile,
): Promise<ServiceResult<CaseFile>> {
  // A project file is eligible only at the edition the reviewer actually selected.
  const result = await db
    .from("document_versions")
    .select(
      "id,filename,file_type,version_number,storage_path,content_sha256,created_at,document:documents!document_versions_document_id_fkey!inner(project_id,archived_at,current_version_id)",
    )
    .eq("document_id", draft.document_id)
    .eq("id", draft.version_id)
    .eq("document.project_id", projectId)
    .is("document.archived_at", null)
    .is("deleted_at", null)
    .maybeSingle();
  if (result.error) throw result.error;
  const row = result.data;
  if (!row?.storage_path) return failure("not_found", "The selected draft is unavailable.");
  const doc = row.document as unknown as {
    current_version_id: string;
    project_id: string;
    archived_at: string | null;
  };
  if (!doc || doc.project_id !== projectId || doc.archived_at)
    return failure("not_found", "The selected draft is unavailable.");
  if (
    doc.current_version_id !== draft.version_id ||
    (draft.content_sha256 && row.content_sha256 !== draft.content_sha256)
  )
    return failure(
      "conflict",
      "The draft changed. Refresh the project and review the draft again.",
    );
  return ok({
    path: row.storage_path,
    fileType: row.file_type || documentSuffix(row.filename ?? ""),
    hash: row.content_sha256,
    filename: row.filename,
    version: row.version_number,
    savedAt: row.created_at,
  });
}

const changed = () =>
  failure("conflict", "A source changed. Refresh the project and review the selection again.");
const unreadable = () =>
  failure(
    "validation",
    "A selected file could not be read. Check the original or select a different file.",
  );

export async function readCaseMaterial(
  file: CaseFile,
  label: string,
  model: string | undefined,
  budget: VisualReadBudget,
  signal: AbortSignal,
  purpose: "analysis" | "comparison" = "analysis",
): Promise<ServiceResult<Material>> {
  signal.throwIfAborted();
  const image = rasterDocumentContentType(file.fileType);
  if (image) {
    if (!model)
      return failure(
        "validation",
        "For reference checks, paste the draft or choose a file with selectable text.",
      );
    const photo = await readVisualEvidence({
      label,
      mediaType: image,
      storagePath: file.path,
      budget,
      signal,
    });
    if ("error" in photo) return failure("validation", photo.error);
    if (file.hash && contentSha256(photo.media.bytes) !== file.hash) return changed();
    return ok({ text: "", media: photo.media });
  }
  const raw = await downloadWithinLimit(file.path, 32 * 1024 * 1024, signal);
  if (!raw && purpose === "comparison") return ok({ text: "", incomplete: true });
  if (!raw) return failure("validation", "A source exceeds 32 MB. Split it before analysis.");
  if (file.hash && contentSha256(raw) !== file.hash) return changed();
  const bytes = Uint8Array.from(raw).buffer;
  if (file.fileType === "pdf") {
    const view = await withExtractionRequest((extract) => extract("pdfChatView", bytes));
    if (!view.pageCount) return unreadable();
    if (!view.notice) return ok({ text: view.text, pageStarts: view.pageStarts });
    if (purpose === "comparison") return ok({ text: "", incomplete: true });
    if (!model)
      return failure(
        "validation",
        "For reference checks, paste the draft or choose a file with selectable text.",
      );
    if (!supportsNativePdfInput(model))
      return failure(
        "validation",
        "The selected model cannot read scanned PDF pages. Choose a supported model or provide a text version.",
      );
    const scan = await readVisualEvidence({
      label,
      mediaType: "application/pdf",
      storagePath: file.path,
      budget,
      signal,
      pdf: { original: bytes, pageCount: view.pageCount },
    });
    if ("error" in scan) return failure("validation", scan.error);
    return ok({ text: view.text, pageStarts: view.pageStarts, media: scan.media });
  }
  const { text, textlessPageCount } = await withExtractionRequest((extract) =>
    extract("documentText", bytes, { fileType: file.fileType }),
  );
  if (purpose === "comparison" && (textlessPageCount || !text.trim()))
    return ok({ text: "", incomplete: true });
  return text.trim() ? ok({ text }) : unreadable();
}

export function selectCaseEvidence(
  entries: EvidenceEntry[],
  requested: CaseAnalysisRequest["items"],
): ServiceResult<EvidenceEntry[]> {
  const selected = new Map(requested.map((item) => [item.id, item.updated_at]));
  if (selected.size !== requested.length)
    return failure("validation", "Select one or more distinct evidence entries.");
  const chosen = entries.filter(
    ({ item, storagePath }) =>
      selected.has(item.id) &&
      selected.get(item.id) === item.updated_at &&
      item.availability === "available" &&
      storagePath,
  );
  if (chosen.length !== selected.size) return changed();
  return ok(chosen);
}

export async function readCaseEvidence(
  entries: EvidenceEntry[],
  model: string,
  budget: VisualReadBudget,
  signal: AbortSignal,
): Promise<ServiceResult<ReadEvidence[]>> {
  const evidence: ReadEvidence[] = [];
  let textLength = 0;
  for (const { item, storagePath, hash } of entries) {
    if (!storagePath) return changed();
    const { id, filename, number, version_number, locator } = item;
    const result = await readCaseMaterial(
      {
        path: storagePath,
        hash,
        filename,
        fileType: item.file_type || documentSuffix(filename),
        version: version_number,
      },
      "E" + number,
      model,
      budget,
      signal,
    );
    if (!result.ok) return result;
    const material = result.data;
    textLength += material.text.length;
    if (textLength > 90000)
      return failure(
        "validation",
        "The selected evidence exceeds 90,000 characters. Analyze smaller groups.",
      );
    const input = material.media ? (material.text ? "mixed" : "visual") : "text";
    evidence.push({ source: { id, filename, number, version_number, locator, input }, material });
  }
  return ok(evidence);
}
