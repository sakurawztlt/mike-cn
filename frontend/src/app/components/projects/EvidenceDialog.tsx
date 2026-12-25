"use client";
import { useEffect, useState } from "react";
import type {
  ProjectEvidenceDirectory,
  ProjectEvidenceItem,
  ProjectEvidenceNotes,
} from "@mike/contracts";
import { Modal } from "../modals/Modal";
import { ModalTextarea } from "../modals/ModalTextarea";
import { ModalTextInput } from "../modals/ModalTextInput";
import type { MessageFile } from "../shared/types";
import {
  changeEvidence,
  fileProjectEvidence,
  listDocumentVersions,
  getProjectEvidence,
  MikeApiError,
} from "@/app/lib/mikeApi";
import { useUiText } from "@/app/i18n/uiLanguage";
import { userFacingApiError } from "@/app/lib/userFacingError";

export type EvidenceTarget =
  | { kind: "file"; file: MessageFile }
  | { kind: "edit"; entry: ProjectEvidenceItem };
const blankNotes: ProjectEvidenceNotes = {
  purpose: "",
  locator: "",
  missing: "",
};
const fields = [
  { key: "purpose", label: "Fact to prove", limit: 3000 },
  { key: "locator", label: "Page or location", limit: 200 },
  { key: "missing", label: "Material still needed", limit: 3000 },
] as const;
type NoteKey = keyof ProjectEvidenceNotes;

export function EvidenceDialog({
  projectId,
  target,
  onClose,
  onSaved,
  onDirectoryLoaded,
}: {
  projectId: string;
  target: EvidenceTarget;
  onClose: () => void;
  onDirectoryLoaded?: (directory: ProjectEvidenceDirectory) => void;
  onSaved: (receipt: {
    id: string;
    number: number;
    existing?: boolean;
  }) => void;
}) {
  const t = useUiText();
  const file = target.kind === "file" ? target.file : null;
  const [entry, setEntry] = useState(
    target.kind === "edit" ? target.entry : null,
  );
  const [conflicts, setConflicts] = useState<NoteKey[]>([]);
  const [notice, setNotice] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [notes, setNotes] = useState<ProjectEvidenceNotes>({
    purpose: entry?.purpose ?? "",
    locator: entry?.locator ?? "",
    missing: entry?.missing ?? "",
  });
  const [pin, setPin] = useState<{ id: string; number: number | null } | null>(
    file?.version_id
      ? { id: file.version_id, number: file.version_number ?? null }
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!file?.document_id || file.version_id) return;
    let active = true;
    void listDocumentVersions(file.document_id)
      .then((versions) => {
        const chosen = versions.versions.find(
          (v) =>
            !v.deleted_at &&
            (file.version_number != null
              ? v.version_number === file.version_number
              : v.id === versions.current_version_id),
        );
        if (active) {
          if (chosen) setPin({ id: chosen.id, number: chosen.version_number });
          else setError("The selected file version is unavailable.");
        }
      })
      .catch(() => {
        if (active) setError("The selected file version is unavailable.");
      });
    return () => {
      active = false;
    };
  }, [file]);
  async function reviewLatest(id: string) {
    const directory = await getProjectEvidence(projectId);
    onDirectoryLoaded?.(directory);
    const latest = directory.items.find((item) => item.id === id);
    if (!latest || !directory.can_edit) {
      setUnavailable(true);
      setError(
        latest
          ? "You no longer have edit access. You can copy your draft before closing."
          : "This evidence was removed. You can copy your draft before closing.",
      );
      return;
    }
    if (
      !entry &&
      fields.every(
        ({ key }) => !notes[key].trim() || notes[key].trim() === latest[key],
      )
    ) {
      onSaved({ id: latest.id, number: latest.number, existing: true });
      return;
    }
    const base = entry ?? blankNotes;
    const merged = { ...notes };
    const disputed: NoteKey[] = [];
    for (const { key } of fields) {
      if (notes[key] === base[key]) merged[key] = latest[key];
      else if (latest[key] !== base[key] && latest[key] !== notes[key])
        disputed.push(key);
    }
    setEntry(latest);
    setNotes(merged);
    setConflicts(disputed);
    setNotice(
      entry
        ? "The saved notes changed. Review your draft before saving."
        : "This edition is already filed. Review the existing notes and your draft before saving.",
    );
  }

  async function save() {
    if (busy || unavailable || conflicts.length) return;
    setBusy(true);
    setError("");
    try {
      if (entry) {
        try {
          await changeEvidence(projectId, entry.id, entry.updated_at, notes);
        } catch (cause) {
          if (cause instanceof MikeApiError && cause.status === 403) {
            setUnavailable(true);
            setError(
              "You no longer have edit access. You can copy your draft before closing.",
            );
            return;
          }
          if (!(cause instanceof MikeApiError && cause.status === 409))
            throw cause;
          await reviewLatest(entry.id);
          return;
        }
        onSaved({ id: entry.id, number: entry.number });
      } else if (file?.document_id && pin) {
        const receipt = await fileProjectEvidence(
          projectId,
          { document_id: file.document_id, version_id: pin.id },
          notes,
        );
        if (receipt.existing && fields.some(({ key }) => notes[key].trim()))
          await reviewLatest(receipt.id);
        else onSaved(receipt);
      }
    } catch (cause) {
      setError(
        userFacingApiError(
          cause,
          "Could not save evidence. Your draft is still here. Try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  const num = pin?.number ?? entry?.version_number;
  const pdf =
    entry?.file_type === "pdf" ||
    (entry?.filename ?? file?.filename ?? "").toLowerCase().endsWith(".pdf");
  return (
    <Modal
      open
      className="bg-app-surface!"
      onClose={() => {
        if (!busy) onClose();
      }}
      breadcrumbs={[entry ? t("Edit evidence") : t("File in this project")]}
      cancelAction={{ label: t("Cancel"), disabled: busy, onClick: onClose }}
      primaryAction={{
        label: t(entry ? "Save" : "File evidence"),
        disabled:
          busy || unavailable || conflicts.length > 0 || (!entry && !pin),
        onClick: () => void save(),
      }}
    >
      <div data-modal-scroll className="min-h-0 space-y-4 overflow-y-auto px-1 py-3">
        <p className="break-words font-medium">
          {file?.filename ?? entry?.filename} {num != null && `V${num}`}
        </p>
        {file && !entry && (
          <p className="text-sm text-muted-foreground">
            {t(
              "Project members with access can open this edition after filing.",
            )}
            {!file.version_id &&
              file.version_number == null &&
              " " +
                t(
                  "This old message did not record an edition. Confirm the current edition shown above.",
                )}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {t(notice)}
          </p>
        )}
        {fields.map(({ key, label, limit }) => {
          const Input = key === "locator" ? ModalTextInput : ModalTextarea;
          return (
            <div className="space-y-1" key={key}>
              <label className="block space-y-1 text-sm">
                <span>{t(label)}</span>
                <Input
                  aria-describedby={
                    key === "locator" && pdf
                      ? "evidence-pdf-page-hint"
                      : undefined
                  }
                  maxLength={limit}
                  readOnly={busy || unavailable}
                  value={notes[key]}
                  className="text-base focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                  onChange={(e) =>
                    setNotes({ ...notes, [key]: e.target.value })
                  }
                />
              </label>
              {key === "locator" && pdf && (
                <p
                  id="evidence-pdf-page-hint"
                  className="text-sm text-muted-foreground"
                >
                  {t(
                    "For a PDF, start with “p. 3” to open the third page of the file.",
                  )}
                </p>
              )}
              {entry && conflicts.includes(key) && (
                <div
                  className="space-y-2 rounded-md border border-input p-2 text-sm"
                  role="group"
                  aria-label={t("Compare {0}", t(label))}
                >
                  <p className="whitespace-pre-wrap break-words">
                    {t("Latest saved value")} ·{" "}
                    {entry[key] || t("Not annotated")}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      className="underline underline-offset-2 focus-visible:outline-ring"
                      onClick={() => {
                        setNotes({ ...notes, [key]: entry[key] });
                        setConflicts(
                          conflicts.filter((field) => field !== key),
                        );
                      }}
                    >
                      {t("Use saved value")}
                    </button>
                    <button
                      type="button"
                      className="underline underline-offset-2 focus-visible:outline-ring"
                      onClick={() =>
                        setConflicts(conflicts.filter((field) => field !== key))
                      }
                    >
                      {t("Keep my draft")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
      </div>
    </Modal>
  );
}
