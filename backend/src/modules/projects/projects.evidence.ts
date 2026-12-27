import { randomUUID } from "node:crypto";
import type {
  ProjectEvidenceDirectory,
  ProjectEvidenceItem,
  ProjectEvidenceNotes,
} from "@mike/contracts";
import { checkProjectAccess, ensureDocAccess } from "../../lib/access";
import { selectAllByKey } from "../../lib/batchedQuery";
import { contentSha256 } from "../../lib/documentVersions";
import { findDocumentsOutsideWorkspace } from "../../lib/documentWorkspace";
import { convertedPdfKey } from "../../lib/convert";
import { can } from "../../lib/permissions";
import { downloadFile, storageKey } from "../../lib/storage";
import { copyDocumentVersionFiles } from "../documents/documents.service";
import type { Db } from "./projects.shared";

export type EvidenceActor = { projectId: string; userId: string; userEmail?: string };
type Failure = { ok: false; status: number; detail: string };
const deny = (status: number, detail: string): Failure => ({
  ok: false,
  status,
  detail,
});
const notFound = () => deny(404, "The project or evidence is unavailable.");
const readOnly = () =>
  deny(403, "Edit access is required to file or change evidence.");
const columns =
  "id,number,filename,file_type,document_id,version_id,version_number,purpose,locator,missing,updated_at,filed_sha256,document:documents!project_evidence_document_id_fkey(project_id,archived_at,current_version_id),version:document_versions!project_evidence_version_id_fkey(document_id,deleted_at,content_sha256,storage_path)";
type EvidenceRow = Omit<ProjectEvidenceItem, "availability"> & {
  filed_sha256: string | null;
  document: { project_id: string | null; archived_at: string | null; current_version_id: string | null } | null;
  version: {
    document_id: string;
    deleted_at: string | null;
    content_sha256: string | null;
    storage_path: string | null;
  } | null;
};
function publicEntry(
  { filed_sha256, document, version, ...entry }: EvidenceRow,
  projectId: string,
): ProjectEvidenceItem {
  if (
    !entry.document_id || !entry.version_id ||
    document?.project_id !== projectId || document.archived_at ||
    !version?.storage_path || version.deleted_at ||
    version.document_id !== entry.document_id
  ) return { ...entry, availability: "missing" };
  const changed = filed_sha256 && filed_sha256 !== version.content_sha256;
  return {
    ...entry,
    current_version_id: document.current_version_id,
    availability: changed ? "changed" : "available",
  };
}

// Scope the pinned document and its edition to this project in the same
// read as the notes. Storage paths stay private to export and case analysis.
export async function loadEvidenceEntries(db: Db, actor: EvidenceActor) {
  const access = await checkProjectAccess(
    actor.projectId,
    actor.userId,
    actor.userEmail,
    db,
  );
  if (!access.ok) return notFound();
  const rows = await selectAllByKey<EvidenceRow>("project evidence", () =>
    db
      .from("project_evidence")
      .select(columns)
      .eq("project_id", actor.projectId)
      .is("removed_at", null),
  );
  return {
    ok: true as const,
    canEdit: can(access.projectRole, "docs.organize"),
    canAnalyze: can(access.projectRole, "content.edit"),
    orgId: access.project.org_id,
    entries: rows.sort((a, b) => a.number - b.number).map((row) => ({
      item: publicEntry(row, actor.projectId),
      storagePath: row.version?.storage_path,
      hash: row.filed_sha256 ?? row.version?.content_sha256 ?? null,
    })),
  };
}

export type EvidenceEntry = Extract<
  Awaited<ReturnType<typeof loadEvidenceEntries>>, { ok: true }
>["entries"][number];

export async function listProjectEvidence(
  db: Db,
  actor: EvidenceActor,
): Promise<Failure | { ok: true; value: ProjectEvidenceDirectory }> {
  const result = await loadEvidenceEntries(db, actor);
  if (!result.ok) return result;
  return {
    ok: true,
    value: {
      items: result.entries.map(({ item }) => item),
      can_edit: result.canEdit,
    },
  };
}

/** The chat caller has already obtained the project's read permission for this turn. */
export async function readEvidenceForProjectChat(db: Db, projectId: string) {
  const result = await db
    .from("project_evidence")
    .select(columns)
    .eq("project_id", projectId)
    .is("removed_at", null)
    .order("number")
    .limit(81);
  if (result.error) throw result.error;
  const rows = result.data as unknown as EvidenceRow[];
  return {
    items: rows.slice(0, 80).map((row) => publicEntry(row, projectId)),
    hasMore: rows.length > 80,
  };
}

export async function fileProjectEvidence(
  db: Db,
  actor: EvidenceActor,
  documentId: string,
  versionId: string | null,
  notes: ProjectEvidenceNotes,
): Promise<
  | Failure
  | { ok: true; value: { id: string; number: number; existing: boolean } }
> {
  const access = await checkProjectAccess(
    actor.projectId,
    actor.userId,
    actor.userEmail,
    db,
  );
  if (!access.ok) return notFound();
  if (!can(access.projectRole, "docs.organize")) return readOnly();
  const { data: doc, error } = await db
    .from("documents")
    .select("id,user_id,project_id,org_id,workflow_id,current_version_id")
    .eq("id", documentId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) throw error;
  if (
    !doc ||
    !(await ensureDocAccess(doc, actor.userId, actor.userEmail, db)).ok
  )
    return notFound();
  const copy = doc.project_id !== actor.projectId;
  if (
    copy &&
    (doc.user_id !== actor.userId ||
      (
        await findDocumentsOutsideWorkspace(
          db,
          [documentId],
          access.project.org_id,
          { includeWorkflowAssets: true },
        )
      ).length)
  )
    return deny(
      403,
      "Only your own readable material in this workspace can be filed here.",
    );
  const pin = versionId ?? doc.current_version_id;
  if (!pin) return notFound();
  const { data: v, error: verErr } = await db
    .from("document_versions")
    .select(
      "id,text_revision,storage_path,pdf_storage_path,file_type,filename,content_sha256",
    )
    .eq("id", pin)
    .eq("document_id", documentId)
    .is("deleted_at", null)
    .maybeSingle();
  if (verErr) throw verErr;
  if (!v?.storage_path) return notFound();
  const { data: existing, error: findErr } = await db
    .from("project_evidence")
    .select("id,number")
    .eq("project_id", actor.projectId)
    .or(`source_version_id.eq.${v.id},version_id.eq.${v.id}`)
    .is("removed_at", null)
    .maybeSingle();
  if (findErr) throw findErr;
  if (existing)
    return {
      ok: true,
      value: { id: existing.id, number: existing.number, existing: true },
    };

  const copyId = copy ? randomUUID() : null;
  let paths: Record<string, string | null> = {};
  if (copyId) {
    const bytes = await downloadFile(v.storage_path);
    if (!bytes) return notFound();
    const hash = contentSha256(bytes);
    if (v.content_sha256 && hash !== v.content_sha256)
      return deny(
        409,
        "The source changed. Reopen the attachment and try again.",
      );
    const target = storageKey(actor.userId, copyId, v.filename ?? "document");
    const pdf = convertedPdfKey(actor.userId, copyId);
    // Reserve cleanup before any object write. The durable worker checks references,
    // including when two filings race or the transaction receipt is lost.
    const guard = await db
      .from("db_jobs")
      .insert({
        kind: "document.cleanup",
        payload: { keys: [target, pdf] },
        max_attempts: 8,
        run_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
    if (guard.error) throw guard.error;
    const written = await copyDocumentVersionFiles({
      source: {
        storage_path: v.storage_path,
        pdf_storage_path: v.pdf_storage_path,
        file_type: v.file_type,
      },
      sourceBytes: bytes,
      storagePath: target,
      pdfStoragePath: pdf,
      transport: "download",
      rendition: "optional",
    });
    paths = {
      storage_path: target,
      pdf_storage_path: written.pdfStoragePath,
      content_sha256: hash,
    };
  }
  const filingId = randomUUID();
  const result = await db.rpc("file_project_evidence", {
    p_project: actor.projectId,
    p_actor: actor.userId,
    p_email: actor.userEmail ?? "",
    p_document: documentId,
    p_version: pin,
    p_revision: v.text_revision,
    p_copy: copyId,
    p_paths: paths,
    p_notes: { ...notes, filing_id: filingId },
  });
  if (result.error) {
    if (result.error.code === "42501") return readOnly();
    if (result.error.code === "P0002") return notFound();
    if (result.error.code === "40001")
      return deny(
        409,
        "The source changed. Reopen the attachment and try again.",
      );
    throw result.error;
  }
  const item = Array.isArray(result.data) ? result.data[0] : result.data;
  return {
    ok: true,
    value: { id: item.id, number: item.number, existing: item.id !== filingId },
  };
}

export async function updateProjectEvidence(
  db: Db,
  actor: EvidenceActor,
  id: string,
  revision: string,
  notes: ProjectEvidenceNotes | null,
) {
  const access = await checkProjectAccess(
    actor.projectId,
    actor.userId,
    actor.userEmail,
    db,
  );
  if (!access.ok) return notFound();
  if (!can(access.projectRole, "docs.organize")) return readOnly();
  const now = new Date().toISOString();
  const result = await db
    .from("project_evidence")
    .update(
      notes
        ? { ...notes, updated_at: now }
        : { removed_at: now, updated_at: now },
    )
    .eq("id", id)
    .eq("project_id", actor.projectId)
    .eq("updated_at", revision)
    .is("removed_at", null)
    .select("id")
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data
    ? { ok: true as const, value: { id } }
    : deny(
        409,
        "Evidence was updated or removed. Reload the directory before editing.",
      );
}

export function evidenceLink(projectId: string, id: string) {
  return new URL(
    `/projects/${encodeURIComponent(projectId)}/evidence?item=${encodeURIComponent(id)}`,
    process.env.FRONTEND_URL || "http://localhost:3000",
  ).href;
}
