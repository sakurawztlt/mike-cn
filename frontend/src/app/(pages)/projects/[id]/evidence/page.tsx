"use client";
import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ProjectEvidenceDirectory, ProjectEvidenceItem } from "@mike/contracts";
import { PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import { ArrowLeft, Download, ListChecks } from "lucide-react";
import { ProjectCaseAnalysis } from "@/app/components/projects/ProjectCaseAnalysis";
import { SearchBar } from "@/app/components/ui/search-bar";
import { useUiText } from "@/app/i18n/uiLanguage";
import { changeEvidence, MikeApiError, getProjectEvidence } from "@/app/lib/mikeApi";
import { EvidenceDialog, type EvidenceTarget } from "@/app/components/projects/EvidenceDialog";
import { EvidenceExportDialog } from "@/app/components/projects/EvidenceExportDialog";
import { EvidenceOriginal } from "@/app/components/projects/EvidenceOriginal";
import { EvidenceNotes, EvidenceTitle } from "@/app/components/projects/EvidenceSummary";
import {
    evidenceFilters,
    reviewEvidence,
    type EvidenceFilter,
} from "@/app/components/projects/evidenceReview";
import { EvidenceFilePicker } from "@/app/components/projects/EvidenceFilePicker";
import { useProjectWorkspace } from "@/app/components/projects/ProjectWorkspace";
import { FileTypeIcon } from "@/app/components/shared/FileTypeIcon";
import { Modal } from "@/app/components/modals/Modal";
import { userFacingApiError } from "@/app/lib/userFacingError";

export default function EvidencePage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    return <EvidenceDirectory key={id} id={id} />;
}
function EvidenceDirectory({ id }: { id: string }) {
    const t = useUiText();
    const params = useSearchParams();
    const itemId = params.get("item");
    const page = Number(params.get("page"));
    const analysis = !itemId && params.get("view") === "analysis";
    const workspace = useProjectWorkspace();
    const documents = workspace.project?.id === id ? (workspace.project.documents ?? []) : [];
    const [data, setData] = useState<ProjectEvidenceDirectory | null>(null);
    const [revision, setRevision] = useState(0);
    const [error, setError] = useState("");
    const [filed, setFiled] = useState<{ id: string; number: number } | null>(null);
    const [target, setTarget] = useState<EvidenceTarget | null>(null);
    const [remove, setRemove] = useState<ProjectEvidenceItem | null>(null);
    const [removing, setRemoving] = useState(false);
    const base = `/projects/${encodeURIComponent(id)}/evidence`;
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<EvidenceFilter>("all");
    const [exportItems, setExportItems] = useState<ProjectEvidenceItem[] | null>(null);
    const { groups, visible } = useMemo(
        () => reviewEvidence(data?.items ?? [], query, filter),
        [data, query, filter],
    );
    const lastViewed = useRef<string | null>(null);
    const section = useRef<HTMLElement>(null);
    useEffect(() => {
        if (itemId) {
            lastViewed.current = itemId;
            if (section.current) section.current.scrollTop = 0;
        } else if (lastViewed.current) {
            const link = document.getElementById(`evidence-${lastViewed.current}`);
            link?.focus({ preventScroll: true });
            link?.scrollIntoView({ block: "nearest" });
            lastViewed.current = null;
        }
    }, [itemId, analysis]);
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
                    setError(userFacingApiError(e, "Could not load the evidence directory."));
            });
        return () => {
            active = false;
        };
    }, [id, revision]);
    const selected = data?.items.find((e) => e.id === itemId);
    const originalUrl = (entryId: string) => `${base}?item=${encodeURIComponent(entryId)}`;
    return (
        <section
            ref={section}
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-auto px-4 pb-6 sm:px-7"
            aria-label={t(analysis ? "Case analysis" : "Evidence directory")}
        >
            <header className="my-4 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                    <h1 className="font-serif text-2xl">
                        {t(analysis ? "Case analysis" : "Evidence directory")}
                    </h1>
                    {workspace.project?.id === id && (
                        <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                            {workspace.project.name}
                        </p>
                    )}
                </div>
                <Link
                    href={itemId || analysis ? base : `/projects/${id}`}
                    className="inline-flex items-center gap-1 py-1 text-sm underline underline-offset-4"
                    onNavigate={
                        itemId || analysis
                            ? (e) => {
                                  e.preventDefault();
                                  window.history.replaceState(null, "", base);
                              }
                            : undefined
                    }
                >
                    <ArrowLeft aria-hidden className="size-4" />
                    {t(itemId || analysis ? "Back to evidence" : "Project files")}
                </Link>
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
                    <EvidenceOriginal
                        item={selected}
                        page={Number.isSafeInteger(page) && page > 0 ? page : undefined}
                        results={visible}
                        onEdit={
                            data.can_edit
                                ? () => setTarget({ kind: "edit", entry: selected })
                                : undefined
                        }
                        onNavigate={(entryId) =>
                            window.history.replaceState(null, "", originalUrl(entryId))
                        }
                    />
                ) : (
                    <p role="status">{t("Evidence was removed or is unavailable.")}</p>
                ))}
            {data &&
                analysis &&
                (data.can_edit ? (
                    <ProjectCaseAnalysis
                        projectId={id}
                        items={data.items}
                        initialSelection={visible}
                        documents={documents}
                        onDirectoryLoaded={setData}
                    />
                ) : (
                    <p role="status">{t("Edit access is required to analyze this case.")}</p>
                ))}
            {data && !itemId && !analysis && (
                <>
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                        {data.can_edit && documents.length > 0 && (
                            <EvidenceFilePicker
                                documents={documents}
                                items={data.items}
                                onOpen={setTarget}
                            />
                        )}
                        {data.can_edit && (
                            <PillButtonUI
                                tone="white"
                                size="normal"
                                className="sm:ml-auto"
                                onClick={() =>
                                    window.history.pushState(null, "", `${base}?view=analysis`)
                                }
                            >
                                <ListChecks aria-hidden className="size-4" />
                                {t("Case analysis")}
                            </PillButtonUI>
                        )}
                        {data.items.length > 0 && (
                            <PillButtonUI
                                tone="black"
                                size="normal"
                                disabled={!visible.length}
                                onClick={() => setExportItems(visible)}
                            >
                                <Download aria-hidden className="size-4" />
                                {t("Export evidence ({0})", visible.length)}
                            </PillButtonUI>
                        )}
                    </div>
                    {filed && data.items.some((e) => e.id === filed.id) && (
                        <p role="status" className="mb-3 text-sm">
                            <Link className="underline" href={originalUrl(filed.id)}>
                                {t("Filed as evidence {0}", filed.number)}
                            </Link>
                        </p>
                    )}
                    {data.items.length > 0 && (
                        <div className="mb-4 flex flex-wrap items-center gap-3">
                            <SearchBar
                                wrapperClassName="min-w-0 grow basis-64 sm:max-w-sm"
                                inputClassName="text-base sm:text-sm"
                                label={t("Search evidence")}
                                placeholder={t("Number, filename or notes")}
                                clearLabel={t("Clear search")}
                                value={query}
                                onValueChange={setQuery}
                            />
                            <div
                                role="group"
                                aria-label={t("Filter evidence")}
                                className="flex flex-wrap gap-2"
                            >
                                {evidenceFilters.map(({ id, label }) => (
                                    <TabPillButtonUI
                                        key={id}
                                        active={filter === id}
                                        onClick={() => setFilter(id)}
                                    >
                                        {t(label)} {groups[id].length}
                                    </TabPillButtonUI>
                                ))}
                            </div>
                            <span className="sr-only" role="status">
                                {t("Matching evidence: {0}", visible.length)}
                            </span>
                        </div>
                    )}
                    {data.items.length === 0 ? (
                        <p>
                            {t(
                                data.can_edit
                                    ? "Choose a project file or use “File in this project” beside a chat attachment."
                                    : "No evidence has been filed yet.",
                            )}
                        </p>
                    ) : visible.length === 0 ? (
                        <div className="space-y-2 py-8 text-center text-sm">
                            <p>{t("No evidence matches this search and filter.")}</p>
                            <PillButtonUI
                                tone="white"
                                onClick={() => {
                                    setQuery("");
                                    setFilter("all");
                                }}
                            >
                                {t("Show all evidence")}
                            </PillButtonUI>
                        </div>
                    ) : (
                        <ul className="divide-y divide-border border-y border-border">
                            {visible.map((entry) => (
                                <li
                                    key={entry.id}
                                    className="flex flex-wrap items-start gap-x-4 gap-y-2 py-4"
                                >
                                    <div className="min-w-0 flex-1 basis-80 space-y-2">
                                        <Link
                                            id={`evidence-${entry.id}`}
                                            href={originalUrl(entry.id)}
                                            prefetch={false}
                                            className="flex items-start gap-2 font-medium underline underline-offset-4"
                                            onNavigate={(e) => {
                                                e.preventDefault();
                                                window.history.pushState(
                                                    null,
                                                    "",
                                                    originalUrl(entry.id),
                                                );
                                            }}
                                        >
                                            <FileTypeIcon
                                                fileType={entry.file_type ?? entry.filename}
                                                className="mt-1 size-4"
                                            />
                                            <span className="min-w-0 wrap-anywhere">
                                                <EvidenceTitle item={entry} />
                                            </span>
                                        </Link>
                                        <EvidenceNotes item={entry} />
                                    </div>
                                    {data.can_edit && (
                                        <div
                                            role="group"
                                            aria-label={t("Evidence {0}", entry.number)}
                                            className="flex flex-wrap gap-2"
                                        >
                                            <PillButtonUI
                                                tone="white"
                                                onClick={() => setTarget({ kind: "edit", entry })}
                                            >
                                                {t("Edit evidence")}
                                            </PillButtonUI>
                                            <TextButtonUI onClick={() => setRemove(entry)}>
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
            {exportItems && data && (
                <EvidenceExportDialog
                    projectId={id}
                    initialItems={exportItems}
                    total={data.items.length}
                    onDirectoryLoaded={setData}
                    onClose={() => setExportItems(null)}
                />
            )}
            {target && (
                <EvidenceDialog
                    key={target.kind === "edit" ? target.entry.id : target.file.document_id}
                    projectId={id}
                    target={target}
                    onDirectoryLoaded={setData}
                    onClose={() => setTarget(null)}
                    onSaved={(r) => {
                        setTarget(null);
                        setRevision((n) => n + 1);
                        if (r.existing) window.history.pushState(null, "", originalUrl(r.id));
                        else if (target.kind === "file") setFiled(r);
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
                                await changeEvidence(id, remove.id, remove.updated_at, null);
                                setRevision((n) => n + 1);
                            } catch (e) {
                                if (e instanceof MikeApiError && e.status === 409) {
                                    setRevision((n) => n + 1);
                                }
                                setError(
                                    userFacingApiError(e, "The evidence could not be removed."),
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
