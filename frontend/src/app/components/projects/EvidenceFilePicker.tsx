"use client";

import { useEffect, useState } from "react";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";
import { listDocumentVersions, type DocumentVersion } from "@/app/lib/mikeApi";
import type { Document } from "../shared/types";
import type { EvidenceTarget } from "./EvidenceDialog";

const selectClass =
  "w-full min-w-0 max-w-full rounded border border-input bg-background px-2 py-1.5 text-base sm:max-w-64 sm:text-sm focus-visible:outline-2 focus-visible:outline-ring";
type PickerProps = {
  items: ProjectEvidenceItem[];
  onOpen: (target: EvidenceTarget) => void;
};

export function EvidenceFilePicker({
  documents,
  items,
  onOpen,
}: PickerProps & { documents: Document[] }) {
  const t = useUiText();
  const [id, setId] = useState("");
  const source = documents.find((doc) => doc.id === id);
  return (
    <div className="flex w-full min-w-0 max-w-full flex-wrap items-end gap-3 sm:w-auto">
      <label className="grid w-full min-w-0 grid-cols-1 gap-1 text-sm sm:w-64">
        {t("Project file")}
        <select
          className={selectClass}
          value={source?.id ?? ""}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">{t("Select a document")}</option>
          {documents.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.filename}
            </option>
          ))}
        </select>
      </label>
      {source && (
        <EditionPicker
          key={source.id}
          source={source}
          items={items}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}

function EditionPicker({
  source,
  items,
  onOpen,
}: PickerProps & { source: Document }) {
  const t = useUiText();
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [versionId, setVersionId] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    listDocumentVersions(source.id)
      .then((result) => {
        if (!active) return;
        const available = result.versions.filter(
          (version) => !version.deleted_at,
        );
        setVersions(available);
        setVersionId(
          available.find((v) => v.id === result.current_version_id)?.id ?? "",
        );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [source.id, attempt]);
  if (failed)
    return (
      <div role="alert" className="text-sm">
        {t("The selected file version is unavailable.")}{" "}
        <TextButtonUI
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          {t("Retry")}
        </TextButtonUI>
      </div>
    );
  if (!versions)
    return (
      <p role="status" className="text-sm">
        {t("Loading…")}
      </p>
    );
  if (!versions.length)
    return (
      <p role="status" className="text-sm">
        {t("The selected file version is unavailable.")}
      </p>
    );
  const selected = versions.find((v) => v.id === versionId);
  const entry = selected && items.find((e) => e.version_id === selected.id);
  return (
    <>
      <label className="grid w-full min-w-0 grid-cols-1 gap-1 text-sm sm:w-auto">
        {t("File version")}
        <select
          className={selectClass}
          value={versionId}
          onChange={(e) => setVersionId(e.target.value)}
        >
          {!selected && <option value="">{t("Select a version")}</option>}
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.version_number == null
                ? v.filename || source.filename
                : `V${v.version_number}`}
              {v.version_number != null &&
              v.filename &&
              v.filename !== source.filename
                ? ` · ${v.filename}`
                : ""}
            </option>
          ))}
        </select>
      </label>
      <PillButtonUI
        tone="black"
        disabled={!selected}
        onClick={() => {
          if (entry) onOpen({ kind: "edit", entry });
          else if (selected)
            onOpen({
              kind: "file",
              file: {
                document_id: source.id,
                filename: selected.filename || source.filename,
                version_id: selected.id,
                version_number: selected.version_number ?? undefined,
              },
            });
        }}
      >
        {entry
          ? t("Edit notes for evidence {0}", entry.number)
          : t("File in this project")}
      </PillButtonUI>
    </>
  );
}
