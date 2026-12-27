"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Copy, ExternalLink, RefreshCw } from "lucide-react";
import type { ComparisonDocument, EvidenceComparison, ProjectEvidenceItem } from "@mike/contracts";
import { PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";
import { compareProjectEvidence } from "@/app/lib/mikeApi";
import { resolveDocumentViewType } from "@/app/lib/documentViewType";
import { userFacingApiError } from "@/app/lib/userFacingError";
import type { Document } from "../shared/types";
import { DocumentContent } from "../shared/DocumentContent";
import { FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";
import {
    alternateEdition,
    changedWords,
    comparisonUrl,
    evidenceChanges,
    type EvidenceChange,
} from "./evidenceComparison";

function Original({ doc, page }: { doc: ComparisonDocument; page?: number }) {
    return (
        <div className="flex h-[60vh] min-h-80 min-w-0 flex-col overflow-hidden rounded-xl">
            <DocumentContent
                key={doc.version_id}
                mode={{ kind: "document", initialPdfPage: page }}
                document={{
                    document_id: doc.document_id,
                    version_id: doc.version_id,
                    version_number: doc.version_number,
                    title: doc.filename,
                    type: resolveDocumentViewType({
                        filename: doc.filename,
                        fileType: doc.file_type,
                    }),
                    metadata: [],
                    quotes: [],
                }}
            />
        </div>
    );
}

function ChangeRow({
    pair,
    projectId,
    change,
    show,
}: {
    pair: EvidenceComparison;
    projectId: string;
    change: EvidenceChange;
    show: (change: EvidenceChange) => void;
}) {
    const t = useUiText();
    const words = changedWords(change);
    return (
        <li className="grid min-w-0 gap-4 py-4 md:grid-cols-2">
            {(["before", "after"] as const).map((which) => {
                const line = change[which];
                const doc = pair[which];
                const older = which === "before";
                const side = t(older ? "Before" : "After");
                if (!line)
                    return (
                        <p className="text-sm text-muted-foreground" key={which}>
                            {side} · {t("No corresponding passage")}
                        </p>
                    );
                const location = line.page
                    ? t("Page {0}", line.page)
                    : t("Paragraph {0}", line.position);
                const params = new URLSearchParams();
                if (doc.item_id) params.set("item", doc.item_id);
                if (line.page) params.set("page", String(line.page));
                return (
                    <div className="min-w-0 space-y-2" key={which}>
                        <div className="flex flex-wrap items-center gap-x-2 text-sm">
                            <span className="font-medium">{side}</span>
                            {doc.item_id ? (
                                <a
                                    className="inline-flex items-center gap-1 underline underline-offset-4"
                                    href={`/projects/${encodeURIComponent(projectId)}/evidence?${params}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {t("Evidence {0}", doc.evidence_number)} · {location}
                                    <ExternalLink aria-hidden className="size-3.5" />
                                </a>
                            ) : (
                                <TextButtonUI onClick={() => show(change)}>
                                    {t("Current edition")} · {location}
                                </TextButtonUI>
                            )}
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed wrap-anywhere">
                            {words.map((part, index) => {
                                if (part.type === "equal") return part.text;
                                if (older && part.type === "removed")
                                    return (
                                        <del
                                            key={index}
                                            className="rounded bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"
                                        >
                                            {part.text}
                                        </del>
                                    );
                                if (!older && part.type === "added")
                                    return (
                                        <ins
                                            key={index}
                                            className="rounded bg-green-100 text-green-900 underline-offset-4 dark:bg-green-950 dark:text-green-200"
                                        >
                                            {part.text}
                                        </ins>
                                    );
                                return null;
                            })}
                        </p>
                    </div>
                );
            })}
        </li>
    );
}

function CopyChanges({ pair, changes }: { pair: EvidenceComparison; changes: EvidenceChange[] }) {
    const t = useUiText();
    const [copied, setCopied] = useState(false);
    const [manual, setManual] = useState("");
    async function copy() {
        const label = (doc: ComparisonDocument) =>
            [
                doc.evidence_number ? t("Evidence {0}", doc.evidence_number) : t("Current edition"),
                doc.filename,
                doc.version_number == null ? "" : "V" + doc.version_number,
            ]
                .join(" ")
                .trim();
        const line = (part: EvidenceChange["before"]) => {
            if (!part) return t("No corresponding passage");
            const where = part.page ? t("Page {0}", part.page) : t("Paragraph {0}", part.position);
            return where + " · " + part.text;
        };
        const summary = [
            t("Before") + " · " + label(pair.before),
            t("After") + " · " + label(pair.after),
            ...changes.map(
                (change) =>
                    "\n" +
                    t("Before") +
                    " · " +
                    line(change.before) +
                    "\n" +
                    t("After") +
                    " · " +
                    line(change.after),
            ),
        ].join("\n");
        try {
            await navigator.clipboard.writeText(summary);
            setCopied(true);
            setManual("");
        } catch {
            setManual(summary);
            setCopied(false);
        }
    }
    return (
        <>
            <PillButtonUI tone="white" className="sm:ml-auto" onClick={() => void copy()}>
                <Copy aria-hidden className="size-3.5" />
                {t("Copy changes ({0})", changes.length)}
            </PillButtonUI>
            {copied && (
                <span role="status" className="text-muted-foreground">
                    {t("Copied")}
                </span>
            )}
            {manual && (
                <label className="basis-full space-y-1">
                    <span>{t("Select and copy the comparison")}</span>
                    <textarea
                        readOnly
                        className={FORM_CONTROL_GLASS_CLASS + " block min-h-28 py-2 text-base"}
                        value={manual}
                        onFocus={(e) => e.currentTarget.select()}
                    />
                </label>
            )}
        </>
    );
}

function Results({ pair, projectId }: { pair: EvidenceComparison; projectId: string }) {
    const t = useUiText();
    const manual = !pair.before.pages || !pair.after.pages;
    const changes = useMemo(() => (manual ? [] : evidenceChanges(pair)), [manual, pair]);
    const numeric = useMemo(() => changes.filter((change) => change.numeric), [changes]);
    const [view, setView] = useState<"all" | "numbers" | "originals">(manual ? "originals" : "all");
    const [limit, setLimit] = useState(30);
    const [position, setPosition] = useState<EvidenceChange | null>(null);
    const visible = view === "numbers" ? numeric : changes;
    return (
        <>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("Comparison view")}>
                {!manual && (
                    <>
                        <TabPillButtonUI active={view === "all"} onClick={() => setView("all")}>
                            {t("Text changes")} {changes.length}
                        </TabPillButtonUI>
                        <TabPillButtonUI
                            active={view === "numbers"}
                            onClick={() => setView("numbers")}
                        >
                            {t("Number changes")} {numeric.length}
                        </TabPillButtonUI>
                    </>
                )}
                <TabPillButtonUI
                    active={view === "originals"}
                    onClick={() => {
                        setPosition(null);
                        setView("originals");
                    }}
                >
                    {t("View originals")}
                </TabPillButtonUI>
                {view !== "originals" && visible.length > 0 && (
                    <CopyChanges key={view} pair={pair} changes={visible} />
                )}
            </div>
            {manual && (
                <p role="status">
                    {t(
                        "A complete text comparison is unavailable. Check both originals side by side.",
                    )}
                </p>
            )}
            {view === "originals" ? (
                <div className="grid gap-4 md:grid-cols-2">
                    <Original doc={pair.before} page={position?.before?.page} />
                    <Original doc={pair.after} page={position?.after?.page} />
                </div>
            ) : (
                <>
                    <p className="text-muted-foreground">
                        {t(
                            "Text only. Strikethrough shows removals and underline shows additions. Check originals for stamps and handwriting.",
                        )}
                    </p>
                    {!visible.length && (
                        <p role="status">
                            {t(
                                view === "all"
                                    ? "No differences in extracted text."
                                    : "No changes to numeric figures found.",
                            )}
                        </p>
                    )}
                    <ol className="divide-y divide-border border-t border-border">
                        {visible.slice(0, limit).map((change, index) => (
                            <ChangeRow
                                key={index}
                                projectId={projectId}
                                change={change}
                                pair={pair}
                                show={(change) => {
                                    setPosition(change);
                                    setView("originals");
                                }}
                            />
                        ))}
                    </ol>
                    {visible.length > limit && (
                        <PillButtonUI tone="white" onClick={() => setLimit(limit + 30)}>
                            {t("Show more changes")}
                        </PillButtonUI>
                    )}
                </>
            )}
        </>
    );
}

function LoadPair({
    projectId,
    before,
    after,
    current,
    refresh,
}: {
    projectId: string;
    before: ProjectEvidenceItem;
    after: ProjectEvidenceItem | "current";
    current?: Document;
    refresh: () => void;
}) {
    const t = useUiText();
    const [pair, setPair] = useState<EvidenceComparison | null>(null);
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const pin = (item: ProjectEvidenceItem) => ({ id: item.id, updated_at: item.updated_at });
        const request = compareProjectEvidence(
            projectId,
            {
                before: pin(before),
                after:
                    after === "current"
                        ? {
                              kind: "file",
                              document_id: before.document_id!,
                              version_id: before.current_version_id!,
                              content_sha256:
                                  current &&
                                  current.current_version_id === before.current_version_id
                                      ? current.content_sha256
                                      : undefined,
                          }
                        : pin(after),
            },
            signal,
        );
        void request
            .then((data) => {
                if (!signal.aborted) setPair(data);
            })
            .catch((cause) => {
                if (!signal.aborted)
                    setError(userFacingApiError(cause, "Could not compare these originals."));
            });
        return () => controller.abort();
    }, [projectId, before, after, current]);
    if (error)
        return (
            <p role="alert">
                {t(error)} <TextButtonUI onClick={refresh}>{t("Refresh")}</TextButtonUI>
            </p>
        );
    if (!pair) return <p role="status">{t("Reading both editions…")}</p>;
    return <Results pair={pair} projectId={projectId} />;
}

export function EvidenceComparisonView({
    projectId,
    items,
    documents,
    beforeId,
    afterId,
    refresh,
}: {
    projectId: string;
    items: ProjectEvidenceItem[];
    documents: Document[];
    beforeId: string | null;
    afterId: string | null;
    refresh: () => void;
}) {
    const t = useUiText();
    const available = items.filter(
        (item) => item.availability === "available" && item.document_id && item.version_id,
    );
    const earlier = available.find(
        (item) => item.current_version_id && item.current_version_id !== item.version_id,
    );
    const left = beforeId
        ? available.find((item) => item.id === beforeId)
        : (earlier ?? available[0]);
    const alternate = left && alternateEdition(left, items);
    const current = documents.find((doc) => doc.id === left?.document_id);
    // Files from different documents need an explicit choice. Never open
    // an unrelated original just because it follows the selected filing.
    const sameFile = alternate === "current" ? "current" : alternate?.id;
    const rightId =
        afterId === "current"
            ? left?.current_version_id !== left?.version_id
                ? sameFile
                : undefined
            : (afterId ?? sameFile);
    const right =
        rightId === "current" && alternate === "current"
            ? "current"
            : available.find((item) => item.id === rightId && item.id !== left?.id);
    const selectPair = (from: string, to?: string) =>
        window.history.replaceState(null, "", comparisonUrl(projectId, from, to));
    const label = (item: ProjectEvidenceItem) =>
        t("Evidence {0}", item.number) +
        (item.version_number == null ? "" : " · V" + item.version_number) +
        " · " +
        item.filename;

    return (
        <div className="space-y-4 pb-6 text-sm">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]">
                <label className="grid min-w-0 gap-1">
                    {t("Before")}
                    <select
                        className={FORM_CONTROL_GLASS_CLASS + " h-10 min-w-0 text-base sm:text-sm"}
                        value={left?.id ?? ""}
                        onChange={(event) => {
                            const next = event.target.value;
                            selectPair(
                                next,
                                afterId && afterId !== "current" && afterId !== next
                                    ? afterId
                                    : undefined,
                            );
                        }}
                    >
                        {!left && <option value="">{t("Select a document")}</option>}
                        {available.map((item) => (
                            <option key={item.id} value={item.id}>
                                {label(item)}
                            </option>
                        ))}
                    </select>
                </label>
                <PillButtonUI
                    className="w-fit"
                    tone="white"
                    disabled={!left || !right || right === "current"}
                    onClick={() => {
                        if (left && right && right !== "current") selectPair(right.id, left.id);
                    }}
                >
                    <ArrowLeftRight aria-hidden className="size-3.5" />
                    {t("Swap")}
                </PillButtonUI>
                <label className="grid min-w-0 gap-1">
                    {t("After")}
                    <select
                        className={FORM_CONTROL_GLASS_CLASS + " h-10 min-w-0 text-base sm:text-sm"}
                        value={right === "current" ? "current" : (right?.id ?? "")}
                        disabled={!left}
                        onChange={(event) => {
                            if (left) selectPair(left.id, event.target.value);
                        }}
                    >
                        {!right && <option value="">{t("Select a document")}</option>}
                        {alternate === "current" && (
                            <option value="current">
                                {t("Current edition")}{" "}
                                {current?.active_version_number &&
                                    "V" + current.active_version_number}
                            </option>
                        )}
                        {available
                            .filter((entry) => entry.id !== left?.id)
                            .map((item) => (
                                <option key={item.id} value={item.id}>
                                    {label(item)}
                                </option>
                            ))}
                    </select>
                </label>
                <PillButtonUI className="w-fit" tone="white" onClick={refresh}>
                    <RefreshCw aria-hidden className="size-3.5" />
                    {t("Refresh")}
                </PillButtonUI>
            </div>
            {left && right ? (
                <LoadPair
                    key={[
                        left.id,
                        left.updated_at,
                        right === "current" ? left.current_version_id : right.id,
                        right === "current" ? current?.content_sha256 : right.updated_at,
                    ].join(":")}
                    before={left}
                    after={right}
                    projectId={projectId}
                    current={right === "current" ? current : undefined}
                    refresh={refresh}
                />
            ) : (
                <p role="status">
                    {t(
                        (beforeId && !left) || (afterId && !right)
                            ? "A chosen edition is unavailable. Select another pair."
                            : "Choose two different editions.",
                    )}
                </p>
            )}
        </div>
    );
}
