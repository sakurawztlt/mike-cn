"use client";
import { useEffect, useState } from "react";
import type {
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
} from "@/app/lib/mikeApi";
import { useUiText } from "@/app/i18n/uiLanguage";
import { userFacingApiError } from "@/app/lib/userFacingError";

export type EvidenceTarget =
  | { kind: "file"; file: MessageFile }
  | { kind: "edit"; entry: ProjectEvidenceItem };
export function EvidenceDialog({
  projectId,
  target,
  onClose,
  onSaved,
}: {
  projectId: string;
  target: EvidenceTarget;
  onClose: () => void;
  onSaved: (receipt: {
    id: string;
    number: number;
    existing?: boolean;
  }) => void;
}) {
  const t = useUiText();
  const file = target.kind === "file" ? target.file : null;
  const entry = target.kind === "edit" ? target.entry : null;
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
  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (file?.document_id && pin)
        onSaved(
          await fileProjectEvidence(
            projectId,
            { document_id: file.document_id, version_id: pin.id },
            notes,
          ),
        );
      else if (entry) {
        await changeEvidence(projectId, entry.id, entry.updated_at, notes);
        onSaved({ id: entry.id, number: entry.number });
      }
    } catch (cause) {
      setError(
        userFacingApiError(
          cause,
          "Evidence could not be saved. Reopen the directory and try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  const num = pin?.number ?? entry?.version_number;
  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      breadcrumbs={[entry ? t("Edit evidence") : t("File in this project")]}
      primaryAction={{
        label: t(entry ? "Save" : "File evidence"),
        disabled: busy || (!entry && !pin),
        onClick: () => void save(),
      }}
    >
      <div className="space-y-4 px-1 py-3">
        <p className="break-words font-medium">
          {file?.filename ?? entry?.filename} {num != null && `V${num}`}
        </p>
        {file && (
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
        <label className="block space-y-1 text-sm">
          <span>{t("Fact to prove")}</span>
          <ModalTextarea
            maxLength={3000}
            value={notes.purpose}
            onChange={(e) => setNotes({ ...notes, purpose: e.target.value })}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("Page or location")}</span>
          <ModalTextInput
            maxLength={200}
            value={notes.locator}
            onChange={(e) => setNotes({ ...notes, locator: e.target.value })}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("Material still needed")}</span>
          <ModalTextarea
            maxLength={3000}
            value={notes.missing}
            onChange={(e) => setNotes({ ...notes, missing: e.target.value })}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
      </div>
    </Modal>
  );
}
