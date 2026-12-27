"use client";
import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ProjectEvidenceDirectory, ProjectEvidenceItem } from "@mike/contracts";
import { PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import { ArrowLeft, ArrowLeftRight, Download, History, ListChecks } from "lucide-react";
import { EvidenceComparisonView } from "@/app/components/projects/EvidenceComparisonView";
import { comparisonUrl } from "@/app/components/projects/evidenceComparison";
import {
    SavedCaseReports,
    SavedReportReader,
    reusableSources,
} from "@/app/components/projects/SavedCaseReports";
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
    const compare = !itemId && params.get("view") === "compare";
    const reports = !itemId && params.get("view") === "reports";
    const directory = !itemId && !analysis && !compare && !reports;
    const title = analysis
        ? "Case analysis"
        : compare
          ? "Compare editions"
          : reports
            ? "Saved reports"
            : "Evidence directory";
    const workspace = useProjectWorkspace();
    const documents = workspace.project?.id === id ? (workspace.project.documents ?? []) : [];
    const [data, setData] = useState<ProjectEvidenceDirectory | null>(null);
    const [revision, setRevision] = useState(0);
    const [error, setError] = useState("");
    const [filed, setFiled] = useState<{ id: string; number: number } | null>(null);
    const fromReport = params.get("fromReport");
    const source = documents.find(
        (doc) =>
            doc.id === fromReport &&
            doc.current_version_id &&
            doc.current_version_id === params.get("edition"),
    );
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
        if (!directory && section.current) section.current.scrollTop = 0;
        if (itemId) {
            lastViewed.current = itemId;
        } else if (lastViewed.current) {
            const link = document.getElementById(`evidence-${lastViewed.current}`);
            link?.focus({ preventScroll: true });
            link?.scrollIntoView({ block: "nearest" });
            lastViewed.current = null;
        }
    }, [itemId, directory, analysis, reports, compare]);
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
    const available = data?.items.filter((item) => item.availability === "available") ?? [];
    const canCompare =
        available.length > 1 ||
        available.some(
            (item) => item.current_version_id && item.current_version_id !== item.version_id,
        );
    const originalUrl = (entryId: string) => `${base}?item=${encodeURIComponent(entryId)}`;
    return (
        <section
            ref={section}
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-auto px-4 pb-6 sm:px-7"
            aria-label={t(title)}
        >
            <header className="my-4 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                    <h1 className="font-serif text-2xl">{t(title)}</h1>
                    {workspace.project?.id === id && (
                        <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                            {workspace.project.name}
                        </p>
                    )}
                </div>
                {analysis && (
                    <Link
                        href={`${base}?view=reports`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 py-1 text-sm underline underline-offset-4 sm:ml-auto"
                    >
                        <History aria-hidden className="size-4" />
                        {t("Saved reports")}
                    </Link>
                )}
                <Link
                    href={directory ? `/projects/${id}` : base}
                    className="inline-flex items-center gap-1 py-1 text-sm underline underline-offset-4"
                    onNavigate={
                        !directory
                            ? (e) => {
                                  e.preventDefault();
                                  window.history.replaceState(null, "", base);
                              }
                            : undefined
                    }
                >
                    <ArrowLeft aria-hidden className="size-4" />
                    {t(directory ? "Project files" : "Back to evidence")}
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
                reports &&
                (workspace.projectLoading ? (
                    <p role="status">{t("Loading…")}</p>
                ) : (
                    <SavedCaseReports
                        projectId={id}
                        reportId={params.get("report")}
                        documents={documents}
                        items={data.items}
                        refresh={() => window.location.reload()}
                        onReuse={
                            data.can_edit
                                ? (file) => {
                                      if (!file.current_version_id) return;
                                      const next = new URLSearchParams({
                                          view: "analysis",
                                          fromReport: file.id,
                                          edition: file.current_version_id,
                                      });
                                      window.history.pushState(null, "", `${base}?${next}`);
                                  }
                                : undefined
                        }
                    />
                ))}
            {data &&
                compare &&
                (workspace.projectLoading ? (
                    <p role="status">{t("Loading…")}</p>
                ) : (
                    <EvidenceComparisonView
                        projectId={id}
                        documents={documents}
                        items={data.items}
                        beforeId={params.get("before")}
                        afterId={params.get("after")}
                        refresh={() => window.location.reload()}
                    />
                ))}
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
                (!data.can_edit ? (
                    <p role="status">{t("Edit access is required to analyze this case.")}</p>
                ) : fromReport && workspace.projectLoading ? (
                    <p role="status">{t("Loading…")}</p>
                ) : fromReport && !source ? (
                    <p role="alert">
                        {t(
                            "The original report changed or was removed. Open Saved reports to choose an edition.",
                        )}
                    </p>
                ) : source ? (
                    <SavedReportReader
                        key={source.id + source.current_version_id}
                        projectId={id}
                        file={source}
                    >
                        {(review) => (
                            <ProjectCaseAnalysis
                                projectId={id}
                                items={data.items}
                                documents={documents}
                                initialSelection={reusableSources(review)}
                                initialLawDate={review.as_of}
                                onDirectoryLoaded={setData}
                            />
                        )}
                    </SavedReportReader>
                ) : (
                    <ProjectCaseAnalysis
                        projectId={id}
                        items={data.items}
                        initialSelection={visible}
                        documents={documents}
                        onDirectoryLoaded={setData}
                    />
                ))}
            {data && directory && (
                <>
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                        {data.can_edit && documents.length > 0 && (
                            <EvidenceFilePicker
                                documents={documents}
                                items={data.items}
                                onOpen={setTarget}
                            />
                        )}
                        <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap sm:items-center max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-9 max-sm:[&_button]:px-2 max-sm:[&_button]:text-xs">
                            <PillButtonUI
                                tone="white"
                                size="normal"
                                onClick={() =>
                                    window.history.pushState(null, "", `${base}?view=reports`)
                                }
                            >
                                <History aria-hidden className="size-4" />
                                {t("Saved reports")}
                            </PillButtonUI>
                            {canCompare && (
                                <PillButtonUI
                                    tone="white"
                                    size="normal"
                                    onClick={() =>
                                        window.history.pushState(null, "", comparisonUrl(id))
                                    }
                                >
                                    <ArrowLeftRight aria-hidden className="size-4" />
                                    {t("Compare editions")}
                                </PillButtonUI>
                            )}
                            {data.can_edit && (
                                <PillButtonUI
                                    tone="white"
                                    size="normal"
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
                                        {entry.current_version_id &&
                                            entry.version_id !== entry.current_version_id &&
                                            entry.availability === "available" && (
                                                <Link
                                                    href={comparisonUrl(id, entry.id, "current")}
                                                    prefetch={false}
                                                    className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4"
                                                >
                                                    <ArrowLeftRight
                                                        aria-hidden
                                                        className="size-3.5"
                                                    />
                                                    {t("Compare with current edition")}
                                                </Link>
                                            )}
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
