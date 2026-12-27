"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRight, ExternalLink, ListChecks, RefreshCw } from "lucide-react";
import type { ProjectEvidenceItem, SavedCaseReview } from "@mike/contracts";
import { PillButtonUI, TabPillButtonUI } from "@mike/ui";
import { useUiLanguage, useUiText } from "@/app/i18n/uiLanguage";
import { reviewSavedCase } from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { DocumentContent } from "../shared/DocumentContent";
import type { Document } from "../shared/types";
import { FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";
import { EvidenceTitle } from "./EvidenceSummary";
import { ProvisionText } from "./CaseReport";
import { alternateEdition, comparisonUrl } from "./evidenceComparison";

// This is the default filename convention, not proof of origin. The
// reader checks the body and accepts renamed reports via the file picker.
const generatedName = /^(?:案件研判|文书本地核对|文书引用核对)（团队内部）-\d{14}\.docx$/iu;

type HistoryProps = {
    projectId: string;
    items: ProjectEvidenceItem[];
    documents: Document[];
    reportId: string | null;
    onReuse?: (file: Document) => void;
    refresh: () => void;
};

function ReportEvidence({
    projectId,
    items,
    citation,
}: {
    projectId: string;
    items: ProjectEvidenceItem[];
    citation: SavedCaseReview["citations"][number];
}) {
    const t = useUiText();
    const { number, item, pages, updated } = citation;
    if (!item)
        return (
            <li className="py-3 text-destructive">
                {t("Evidence {0}", number)} · {t("No longer in the directory")}
            </li>
        );
    const params = new URLSearchParams({ item: item.id });
    if (pages[0]) params.set("page", String(pages[0]));
    const other = alternateEdition(item, items);
    const hasDifferentCurrent =
        item.current_version_id && item.current_version_id !== item.version_id;
    return (
        <li className="space-y-1 py-3">
            <a
                className="wrap-anywhere underline underline-offset-4"
                target="_blank"
                rel="noopener noreferrer"
                href={`/projects/${encodeURIComponent(projectId)}/evidence?${params}`}
            >
                <EvidenceTitle item={item} />
                {pages[0] && " · " + t("Page {0}", pages[0])}
                <ExternalLink className="ml-1 inline size-3.5" aria-hidden />
            </a>
            {pages.slice(1).map((page) => (
                <a
                    className="ml-2 underline underline-offset-4"
                    target="_blank"
                    rel="noopener noreferrer"
                    key={page}
                    href={`/projects/${encodeURIComponent(projectId)}/evidence?item=${encodeURIComponent(item.id)}&page=${page}`}
                >
                    {t("Page {0}", page)}
                </a>
            ))}
            {item.availability !== "available" && (
                <p className="text-destructive">{t("Check the filed edition")}</p>
            )}
            {updated && <p className="font-medium">{t("Updated since this report was saved")}</p>}
            {item.missing && (
                <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                    {t("Material still needed")} · {item.missing}
                </p>
            )}
            {hasDifferentCurrent && other && (
                <Link
                    prefetch={false}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 py-1 font-medium underline underline-offset-4"
                    href={comparisonUrl(
                        projectId,
                        item.id,
                        other === "current" ? "current" : other.id,
                    )}
                >
                    <ArrowLeftRight className="size-3.5" aria-hidden />{" "}
                    {t("Compare with current edition")}
                </Link>
            )}
        </li>
    );
}

export function SavedReportReader({
    projectId,
    file,
    children,
}: {
    projectId: string;
    file: Document;
    children: (review: SavedCaseReview) => ReactNode;
}) {
    const t = useUiText();
    const [review, setReview] = useState<SavedCaseReview | null>(null);
    const [error, setError] = useState("");
    const { id, current_version_id, content_sha256 } = file;
    useEffect(() => {
        if (!current_version_id) return;
        const controller = new AbortController();
        const { signal } = controller;
        void reviewSavedCase(
            projectId,
            {
                kind: "file",
                document_id: id,
                version_id: current_version_id,
                content_sha256,
            },
            signal,
        )
            .then((data) => {
                if (!signal.aborted) setReview(data);
            })
            .catch((cause) => {
                if (!signal.aborted)
                    setError(
                        userFacingApiError(
                            cause,
                            "Could not check this report. Refresh and try again.",
                        ),
                    );
            });
        return () => controller.abort();
    }, [projectId, id, current_version_id, content_sha256]);
    if (error)
        return (
            <p role="alert" className="text-destructive">
                {t(error)}
            </p>
        );
    if (!review)
        return <p role="status">{t("Checking the saved report against the directory…")}</p>;
    return children(review);
}

export function reusableSources(review: SavedCaseReview) {
    return review.citations.flatMap(({ item }) =>
        item?.availability === "available" ? [item] : [],
    );
}

function ReportProvisions({ review }: { review: SavedCaseReview }) {
    const t = useUiText();
    return (
        <div className="space-y-3 wrap-anywhere">
            <p className="text-muted-foreground">
                {t(
                    review.as_of
                        ? "Checked by statute name and article number. Check for renumbering and transitional provisions."
                        : "No law date was recorded. These results use the current library edition.",
                )}
            </p>
            {review.provisions_truncated && (
                <p role="status">
                    {t(
                        "Only part of the report was checked. Review further citations in the original.",
                    )}
                </p>
            )}
            <div className="divide-y divide-border border-t border-border">
                {review.provisions.map(({ at_date: historical, current }, index) => {
                    const { law, article } = current;
                    return (
                        <details key={law + article} open={index === 0} className="py-3">
                            <summary className="cursor-pointer font-medium">
                                {`《${law}》${article}`}
                                {historical?.source &&
                                    current.source &&
                                    " · " +
                                        t(
                                            historical.source.text === current.source.text
                                                ? "Same text at this article number"
                                                : "Text differs at this article number",
                                        )}
                                {(!current.source || (historical && !historical.source)) &&
                                    " · " + t("Check the article number")}
                            </summary>
                            <div
                                className={
                                    "mt-3 grid gap-5" + (historical ? " lg:grid-cols-2" : "")
                                }
                            >
                                {historical && (
                                    <div className="min-w-0 space-y-2">
                                        <h3 className="font-medium">
                                            {t("Law as of {0}", review.as_of)}
                                        </h3>
                                        <ProvisionText source={historical.source} />
                                    </div>
                                )}
                                <div className="min-w-0 space-y-2">
                                    <h3 className="font-medium">{t("Current library edition")}</h3>
                                    <ProvisionText source={current.source} />
                                </div>
                            </div>
                        </details>
                    );
                })}
            </div>
        </div>
    );
}

function OpenReport({
    projectId,
    items,
    file,
    onReuse,
    review,
}: Pick<HistoryProps, "projectId" | "items" | "onReuse"> & {
    file: Document;
    review: SavedCaseReview;
}) {
    const { t, language } = useUiLanguage();
    const [view, setView] = useState<"links" | "statutes" | "original">("links");
    const usable = reusableSources(review);
    const title = review.mode === "analysis" ? "Internal case report" : "Local checks";
    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-base font-medium wrap-anywhere">
                        {generatedName.test(file.filename) ? t(title) : file.filename}
                    </h2>
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                        <span>
                            {t(
                                "Saved {0}",
                                new Date(review.saved_at).toLocaleString(language, {
                                    dateStyle: "medium",
                                    timeStyle: "short",
                                }),
                            )}
                        </span>
                        {review.as_of && <span>{t("Law as of {0}", review.as_of)}</span>}
                    </p>
                </div>
                {onReuse && usable.length > 0 && (
                    <PillButtonUI tone="black" size="normal" onClick={() => onReuse(file)}>
                        <ListChecks className="size-4" aria-hidden />{" "}
                        {t("Reuse available evidence ({0})", usable.length)}
                    </PillButtonUI>
                )}
            </div>
            <div role="group" aria-label={t("Report sections")} className="flex flex-wrap gap-2">
                <TabPillButtonUI active={view === "links"} onClick={() => setView("links")}>
                    {t("Check sources")}
                </TabPillButtonUI>
                {(review.provisions.length > 0 || review.provisions_truncated) && (
                    <TabPillButtonUI
                        active={view === "statutes"}
                        onClick={() => setView("statutes")}
                    >
                        {t("Check statutes ({0})", review.provisions.length)}
                    </TabPillButtonUI>
                )}
                <TabPillButtonUI active={view === "original"} onClick={() => setView("original")}>
                    {t("Report original")}
                </TabPillButtonUI>
            </div>
            {view === "statutes" ? (
                <ReportProvisions review={review} />
            ) : view === "original" ? (
                <div className="flex h-[65vh] min-h-80 min-w-0 flex-col overflow-hidden rounded-xl">
                    <DocumentContent
                        mode={{ kind: "document" }}
                        document={{
                            document_id: file.id,
                            title: file.filename,
                            type: "docx",
                            version_id: file.current_version_id,
                            version_number: file.active_version_number,
                            metadata: [],
                            quotes: [],
                        }}
                    />
                </div>
            ) : (
                <div className="grid gap-6 lg:grid-cols-2">
                    <section className="min-w-0">
                        <h3 className="border-b border-border pb-2 font-medium">
                            {t("Sources linked in report")} · {review.citations.length}
                        </h3>
                        {!review.citations.length && (
                            <p className="mt-3">
                                {t("This report has no links to filed originals.")}
                            </p>
                        )}
                        <ul className="divide-y divide-border">
                            {review.citations.map((citation) => (
                                <ReportEvidence
                                    key={citation.number}
                                    projectId={projectId}
                                    items={items}
                                    citation={citation}
                                />
                            ))}
                        </ul>
                    </section>
                    <section className="min-w-0">
                        {review.unresolved.length > 0 && (
                            <>
                                <h3 className="border-b border-border pb-2 font-medium">
                                    {t("Unresolved references in this report")} ·{" "}
                                    {review.unresolved.length}
                                </h3>
                                <ul className="mb-4 divide-y divide-border">
                                    {review.unresolved.map(({ number, item }) => (
                                        <li key={number} className="py-3 wrap-anywhere">
                                            {item ? (
                                                <a
                                                    href={`/projects/${encodeURIComponent(projectId)}/evidence?item=${encodeURIComponent(item.id)}`}
                                                    className="underline underline-offset-4"
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                >
                                                    {t("Evidence {0}", number)} ·{" "}
                                                    {t(
                                                        item.availability === "available"
                                                            ? "Now filed. Confirm it is the intended source."
                                                            : "Check the filed edition",
                                                    )}
                                                </a>
                                            ) : (
                                                <span className="text-destructive">
                                                    {t("Evidence {0}", number)} ·{" "}
                                                    {t("Number absent from directory")}
                                                </span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                        <h3 className="border-b border-border pb-2 font-medium">
                            {t("Other evidence added or updated since saving")} ·{" "}
                            {review.other_updates.length}
                        </h3>
                        {!review.other_updates.length && (
                            <p className="mt-3">{t("No other additions or updates recorded.")}</p>
                        )}
                        <ul className="divide-y divide-border">
                            {review.other_updates.map((item) => (
                                <ReportEvidence
                                    key={item.id}
                                    projectId={projectId}
                                    items={items}
                                    citation={{
                                        item,
                                        number: item.number,
                                        pages: [],
                                        updated: false,
                                    }}
                                />
                            ))}
                        </ul>
                    </section>
                </div>
            )}
        </>
    );
}

export function SavedCaseReports({
    projectId,
    items,
    documents,
    reportId,
    onReuse,
    refresh,
}: HistoryProps) {
    const { t, language } = useUiLanguage();
    const wordFiles = documents.filter((doc) => doc.current_version_id && doc.file_type === "docx");
    const reports = wordFiles
        .filter((doc) => generatedName.test(doc.filename))
        .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    const other = wordFiles.filter((doc) => !generatedName.test(doc.filename));
    const file = reportId ? wordFiles.find((entry) => entry.id === reportId) : reports[0];
    const time = new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "medium" });
    const option = (doc: Document) => {
        const mode = doc.filename.startsWith("案件研判") ? "Case analysis" : "Local checks";
        const created = Date.parse(doc.created_at ?? "");
        const name =
            generatedName.test(doc.filename) && Number.isFinite(created)
                ? time.format(created) + " · " + t(mode)
                : doc.filename;
        return (
            <option key={doc.id} value={doc.id}>
                {name}
            </option>
        );
    };
    return (
        <div className="space-y-4 pb-6 text-sm">
            <div className="flex flex-wrap items-end gap-3">
                <label className="grid min-w-0 flex-1 gap-1 sm:max-w-lg">
                    {t("Choose a saved report")}
                    <select
                        className={FORM_CONTROL_GLASS_CLASS + " h-10 min-w-0 text-base sm:text-sm"}
                        disabled={!wordFiles.length}
                        title={file?.filename}
                        value={file?.id ?? ""}
                        onChange={(event) => {
                            const params = new URLSearchParams({
                                view: "reports",
                                report: event.target.value,
                            });
                            window.history.replaceState(null, "", "?" + params);
                        }}
                    >
                        {!file && <option value="">{t("Select a document")}</option>}
                        {reports.length > 0 && (
                            <optgroup label={t("Saved reports")}>{reports.map(option)}</optgroup>
                        )}
                        {other.length > 0 && (
                            <optgroup label={t("Other Word files, including renamed reports")}>
                                {other.map(option)}
                            </optgroup>
                        )}
                    </select>
                </label>
                <PillButtonUI tone="white" onClick={refresh}>
                    <RefreshCw aria-hidden className="size-3.5" /> {t("Refresh")}
                </PillButtonUI>
            </div>
            {file ? (
                <SavedReportReader
                    key={[file.id, file.current_version_id, file.content_sha256].join(":")}
                    projectId={projectId}
                    file={file}
                >
                    {(review) => (
                        <OpenReport
                            projectId={projectId}
                            file={file}
                            items={items}
                            onReuse={onReuse}
                            review={review}
                        />
                    )}
                </SavedReportReader>
            ) : (
                <p role="status">
                    {t(
                        reportId
                            ? "This report is unavailable. Select another file."
                            : "Save a report from Case analysis or choose a renamed Word report above.",
                    )}
                </p>
            )}
        </div>
    );
}
