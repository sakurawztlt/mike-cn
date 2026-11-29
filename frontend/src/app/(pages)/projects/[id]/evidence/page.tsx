"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import type {
    ProjectEvidenceDirectory,
    ProjectEvidenceItem,
} from "@mike/contracts";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";
import {
    changeEvidence,
    evidenceExportUrl,
    getProjectEvidence,
} from "@/app/lib/mikeApi";
import {
    EvidenceDialog,
    type EvidenceTarget,
} from "@/app/components/projects/EvidenceDialog";
import { useProjectWorkspace } from "@/app/components/projects/ProjectWorkspace";
import { DocumentContent } from "@/app/components/shared/DocumentContent";
import { resolveDocumentViewType } from "@/app/lib/documentViewType";
import { Modal } from "@/app/components/modals/Modal";
import { userFacingApiError } from "@/app/lib/userFacingError";

export default function EvidencePage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = use(params);
    return <EvidenceDirectory key={id} id={id} />;
}
function EvidenceDirectory({ id }: { id: string }) {
    const t = useUiText();
    const router = useRouter();
    const itemId = useSearchParams().get("item");
    const workspace = useProjectWorkspace();
    const documents = workspace.project?.documents ?? [];
    const [data, setData] = useState<ProjectEvidenceDirectory | null>(null);
    const [revision, setRevision] = useState(0);
    const [error, setError] = useState("");
    const [source, setSource] = useState("");
    const [target, setTarget] = useState<EvidenceTarget | null>(null);
    const [remove, setRemove] = useState<ProjectEvidenceItem | null>(null);
    const [removing, setRemoving] = useState(false);
    const base = `/projects/${id}/evidence`;
    useEffect(() => {
        let active = true;
        getProjectEvidence(id)
            .then((value) => {
                if (active) {
                    setData(value);
                    setError("");
                }
            })
            .catch((e) => {
                if (active)
                    setError(
                        userFacingApiError(
                            e,
                            "Could not load the evidence directory.",
                        ),
                    );
            });
        return () => {
            active = false;
        };
    }, [id, revision]);
    const selected = data?.items.find((e) => e.id === itemId);
    const home = (
        <Link href={base} className="text-sm underline underline-offset-2">
            {t("Back to evidence")}
        </Link>
    );
    return (
        <section
            className="flex h-full min-h-0 flex-1 flex-col overflow-auto px-4 pb-6 sm:px-7"
            aria-label={t("Evidence directory")}
        >
            <header className="my-4 flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-serif text-2xl">
                    {t("Evidence directory")}
                </h1>
                {itemId ? (
                    home
                ) : (
                    <Link
                        href={`/projects/${id}`}
                        className="text-sm underline"
                    >
                        {t("Project files")}
                    </Link>
                )}
            </header>
            {error && (
                <p role="alert">
                    {t(error)}{" "}
                    <TextButtonUI onClick={() => setRevision((x) => x + 1)}>
                        {t("Retry")}
                    </TextButtonUI>
                </p>
            )}
            {!data && !error && <p role="status">{t("Loading…")}</p>}
            {data &&
                itemId &&
                (selected ? (
                    <>
                        <h2 className="break-words text-lg font-medium">
                            {t("Evidence {0}", selected.number)} ·{" "}
                            {selected.filename}{" "}
                            {selected.version_number != null &&
                                `V${selected.version_number}`}
                        </h2>
                        <p className="my-2 text-sm text-muted-foreground">
                            {selected.locator} {selected.purpose}
                        </p>
                        {selected.availability === "available" &&
                        selected.document_id &&
                        selected.version_id ? (
                            <div
                                className="flex min-h-[360px] flex-1 flex-col overflow-hidden"
                                role="region"
                                aria-label={t("Filed original")}
                            >
                                <DocumentContent
                                    key={selected.version_id}
                                    mode={{ kind: "document" }}
                                    document={{
                                        document_id: selected.document_id,
                                        title: selected.filename,
                                        type: resolveDocumentViewType({
                                            filename: selected.filename,
                                            fileType: selected.file_type,
                                        }),
                                        version_id: selected.version_id,
                                        version_number: selected.version_number,
                                        metadata: [],
                                        quotes: [],
                                    }}
                                />
                            </div>
                        ) : (
                            <p role="status">
                                {t(
                                    "The filed original is unavailable or changed. Check the evidence before relying on it.",
                                )}
                            </p>
                        )}
                    </>
                ) : (
                    <p role="status">
                        {t("Evidence was removed or is unavailable.")}
                    </p>
                ))}
            {data && !itemId && (
                <>
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                        {data.can_edit && documents.length > 0 && (
                            <>
                                <label className="text-sm">
                                    {t("Project file")}{" "}
                                    <select
                                        className="max-w-56 rounded border border-input bg-background p-1.5"
                                        value={source}
                                        onChange={(e) =>
                                            setSource(e.target.value)
                                        }
                                    >
                                        <option value="">
                                            {t("Select a document")}
                                        </option>
                                        {documents.map((d) => (
                                            <option key={d.id} value={d.id}>
                                                {d.filename}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <PillButtonUI
                                    tone="black"
                                    disabled={!source}
                                    onClick={() => {
                                        const d = documents.find(
                                            (f) => f.id === source,
                                        );
                                        if (d)
                                            setTarget({
                                                kind: "file",
                                                file: {
                                                    document_id: d.id,
                                                    filename: d.filename,
                                                    version_id:
                                                        d.current_version_id ??
                                                        undefined,
                                                    version_number:
                                                        d.active_version_number ??
                                                        undefined,
                                                },
                                            });
                                    }}
                                >
                                    {t("File evidence")}
                                </PillButtonUI>
                            </>
                        )}
                        {data.items.length > 0 && (
                            <>
                                <a
                                    href={evidenceExportUrl(id, "team")}
                                    className="text-sm underline"
                                    download
                                >
                                    {t("Team Word with source links")}
                                </a>
                                <a
                                    href={evidenceExportUrl(id, "client")}
                                    className="text-sm underline"
                                    download
                                >
                                    {t("Client Word with evidence numbers")}
                                </a>
                            </>
                        )}
                    </div>
                    {data.items.length === 0 ? (
                        <p>
                            {t(
                                "Choose a project file or use “File in this project” beside a chat attachment.",
                            )}
                        </p>
                    ) : (
                        <ul className="divide-y divide-border border-y border-border">
                            {data.items.map((e) => (
                                <li
                                    key={e.id}
                                    className="flex flex-wrap items-start justify-between gap-2 py-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <Link
                                            href={`${base}?item=${e.id}`}
                                            className="break-words font-medium underline underline-offset-2"
                                        >
                                            {t("Evidence {0}", e.number)} ·{" "}
                                            {e.filename}{" "}
                                            {e.version_number != null &&
                                                `V${e.version_number}`}
                                        </Link>
                                        <p className="whitespace-pre-wrap break-words text-sm">
                                            {t("Fact to prove")} ·{" "}
                                            {e.purpose || t("Not annotated")}
                                        </p>
                                        <p className="text-sm">
                                            {t("Page or location")} ·{" "}
                                            {e.locator || t("Not annotated")}
                                        </p>
                                        {e.missing && (
                                            <p className="whitespace-pre-wrap break-words text-sm">
                                                {t("Material still needed")} ·{" "}
                                                {e.missing}
                                            </p>
                                        )}
                                        {e.availability !== "available" && (
                                            <p className="text-sm text-destructive">
                                                {t("Check the filed edition")}
                                            </p>
                                        )}
                                    </div>
                                    {data.can_edit && (
                                        <div>
                                            <TextButtonUI
                                                onClick={() =>
                                                    setTarget({
                                                        kind: "edit",
                                                        entry: e,
                                                    })
                                                }
                                            >
                                                {t("Edit evidence")}
                                            </TextButtonUI>
                                            <TextButtonUI
                                                onClick={() => setRemove(e)}
                                            >
                                                {t("Remove from directory")}
                                            </TextButtonUI>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
            {target && (
                <EvidenceDialog
                    key={
                        target.kind === "edit"
                            ? target.entry.id
                            : target.file.document_id
                    }
                    projectId={id}
                    target={target}
                    onClose={() => setTarget(null)}
                    onSaved={(r) => {
                        setTarget(null);
                        setRevision((n) => n + 1);
                        if (r.existing) router.push(`${base}?item=${r.id}`);
                    }}
                />
            )}
            {remove && (
                <Modal
                    open
                    breadcrumbs={[t("Remove from directory")]}
                    onClose={() => {
                        if (!removing) setRemove(null);
                    }}
                    primaryAction={{
                        label: t("Remove"),
                        variant: "danger",
                        disabled: removing,
                        onClick: async () => {
                            setRemoving(true);
                            try {
                                await changeEvidence(
                                    id,
                                    remove.id,
                                    remove.updated_at,
                                    null,
                                );
                                setRevision((n) => n + 1);
                            } catch (e) {
                                setError(
                                    userFacingApiError(
                                        e,
                                        "The evidence could not be removed.",
                                    ),
                                );
                            } finally {
                                setRemove(null);
                                setRemoving(false);
                            }
                        },
                    }}
                >
                    <p>
                        {t(
                            "Remove evidence {0} from the directory? The project file stays available.",
                            remove.number,
                        )}
                    </p>
                </Modal>
            )}
        </section>
    );
}
