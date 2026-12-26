"use client";

import type { ProjectEvidenceItem } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { useUiText } from "@/app/i18n/uiLanguage";
import { resolveDocumentViewType } from "@/app/lib/documentViewType";
import { DocumentContent } from "../shared/DocumentContent";
import { evidencePageNumber } from "./evidencePageNumber";
import { EvidenceNotes, EvidenceTitle } from "./EvidenceSummary";

export function EvidenceOriginal({
    item,
    page,
    results,
    onEdit,
    onNavigate,
}: {
    item: ProjectEvidenceItem;
    page?: number;
    results: ProjectEvidenceItem[];
    onEdit?: () => void;
    onNavigate: (id: string) => void;
}) {
    const t = useUiText();
    // Saving a note may resolve the last outstanding issue on this entry.
    // Keep it open and navigate by number even if it just left the filter.
    const previous = results.findLast((entry) => entry.number < item.number);
    const next = results.find((entry) => entry.number > item.number);
    const index = results.findIndex((entry) => entry.id === item.id);
    return (
        <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <nav
                    aria-label={t("Review evidence")}
                    className="flex flex-wrap items-center gap-2"
                >
                    <PillButtonUI
                        tone="white"
                        disabled={!previous}
                        onClick={() => previous && onNavigate(previous.id)}
                    >
                        <ChevronLeft aria-hidden className="size-4" />
                        {t("Previous item")}
                    </PillButtonUI>
                    {index >= 0 && (
                        <span className="text-sm tabular-nums text-muted-foreground">
                            {index + 1} / {results.length}
                        </span>
                    )}
                    <PillButtonUI
                        tone="white"
                        disabled={!next}
                        onClick={() => next && onNavigate(next.id)}
                    >
                        {t("Next item")}
                        <ChevronRight aria-hidden className="size-4" />
                    </PillButtonUI>
                </nav>
                {onEdit && (
                    <PillButtonUI tone="white" onClick={onEdit}>
                        <Pencil aria-hidden className="size-3.5" />
                        {t("Edit evidence")}
                    </PillButtonUI>
                )}
            </div>
            <h2 aria-live="polite" className="text-lg font-medium wrap-anywhere">
                <EvidenceTitle item={item} />
            </h2>
            {index < 0 && (
                <p role="status" className="text-sm">
                    {t("This item no longer matches the filter.")}
                </p>
            )}
            <div className="my-2 max-h-40 shrink-0 overflow-y-auto">
                <EvidenceNotes item={item} />
            </div>
            {item.availability === "available" && item.document_id && item.version_id && (
                <div
                    className="flex min-h-[360px] flex-1 flex-col overflow-hidden"
                    role="region"
                    aria-label={t("Filed original")}
                >
                    <DocumentContent
                        key={item.version_id}
                        mode={{
                            kind: "document",
                            initialPdfPage: page ?? evidencePageNumber(item.locator),
                        }}
                        document={{
                            document_id: item.document_id,
                            title: item.filename,
                            type: resolveDocumentViewType({
                                filename: item.filename,
                                fileType: item.file_type,
                            }),
                            version_id: item.version_id,
                            version_number: item.version_number,
                            metadata: [],
                            quotes: [],
                        }}
                    />
                </div>
            )}
        </>
    );
}
