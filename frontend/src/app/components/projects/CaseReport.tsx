"use client";

import { useEffect, useRef, useState } from "react";
import type {
    CaseAnalysisReport,
    CaseAuthority,
    CaseCitation,
    CaseReference,
    CaseSource,
} from "@mike/contracts";
import { Download, ExternalLink, FolderPlus } from "lucide-react";
import { PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { uploadProjectDocument } from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { useProjectWorkspace } from "./ProjectWorkspace";
import { EvidenceTitle } from "./EvidenceSummary";

const checkNames = {
    amount: "Amounts",
    date: "Dates",
    law: "Statutes",
    evidence: "Evidence references",
    other: "Other issues",
};
const statuses = {
    recorded: "Recorded in evidence",
    alleged: "Party statement",
    disputed: "Disputed",
    uncertain: "To verify",
};
type View = "timeline" | "issues" | "findings" | "references" | "sources";

function sourceLink(projectId: string, id: string, page?: number) {
    const params = new URLSearchParams({ item: id });
    if (page) params.set("page", String(page));
    return `/projects/${encodeURIComponent(projectId)}/evidence?${params}`;
}

function Authority({ item }: { item: CaseAuthority }) {
    const t = useUiText();
    const { law, article, source } = item;
    const label = `《${law}》${article}`;
    if (!source)
        return (
            <p className="text-destructive">
                {label} · {t("No matching provision found")}
            </p>
        );
    return (
        <details className="space-y-2">
            <summary className="cursor-pointer font-medium">
                {label} · {t("View provision")}
            </summary>
            <ProvisionText source={source} />
        </details>
    );
}

export function ProvisionText({ source }: { source?: CaseAuthority["source"] }) {
    const t = useUiText();
    if (!source) return <p className="text-destructive">{t("No matching provision found")}</p>;
    return (
        <>
            <p className="text-muted-foreground">
                {source.effective_at && t("Effective {0}", source.effective_at) + " · "}
                {t(source.status)}
            </p>
            <p
                className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg bg-app-surface-active p-3 leading-relaxed"
                tabIndex={0}
            >
                {source.text}
            </p>
            <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block underline underline-offset-4"
            >
                {source.title} · {t("Official source")}{" "}
                <ExternalLink aria-hidden className="inline size-3.5" />
            </a>
            {source.amendments.map((amendment) => (
                <a
                    key={amendment.url}
                    href={amendment.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block underline"
                >
                    {t("Related decision")} · {amendment.title}
                </a>
            ))}
        </>
    );
}

function EvidenceReference({
    projectId,
    item,
}: {
    projectId: string;
    item: Extract<CaseReference, { kind: "evidence" }>;
}) {
    const t = useUiText();
    if (!item.item_id || item.status !== "filed")
        return (
            <p className="text-destructive">
                {t("Evidence {0}", item.number)} ·{" "}
                {t(
                    item.status === "absent"
                        ? "Number absent from directory"
                        : "Check the filed edition",
                )}
            </p>
        );
    return (
        <a
            href={sourceLink(projectId, item.item_id)}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4"
        >
            {t("Evidence {0}", item.number)} · {item.filename}{" "}
            {item.version_number && "V" + item.version_number}
            <ExternalLink aria-hidden className="ml-1 inline size-3.5" />
        </a>
    );
}

function Sources({
    citations,
    originals,
    projectId,
}: {
    citations: CaseCitation[];
    originals: CaseSource[];
    projectId: string;
}) {
    const t = useUiText();
    if (!citations.length)
        return (
            <p className="text-muted-foreground">{t("No original located. Verify manually.")}</p>
        );
    return (
        <ul className="space-y-2">
            {citations.map((ref, index) => {
                const source = originals.find((entry) => entry.number === ref.number);
                if (!source) return null;
                return (
                    <li key={index} className="border-l-2 border-border pl-3">
                        <a
                            className="underline underline-offset-4"
                            href={sourceLink(projectId, source.id, ref.page)}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {t("Evidence {0}", ref.number)}{" "}
                            {source.version_number && "V" + source.version_number}
                            {ref.page && " · " + t("Page {0}", ref.page)}
                            <ExternalLink aria-hidden className="ml-1 inline size-3.5" />
                        </a>
                        {ref.match === "text" ? (
                            <blockquote className="mt-1 whitespace-pre-wrap text-muted-foreground">
                                {ref.quote}
                            </blockquote>
                        ) : (
                            <span className="ml-2 text-muted-foreground">
                                {t(
                                    ref.match === "visual"
                                        ? "Visual reading. Check the original."
                                        : "Quote not located. Verify manually.",
                                )}
                            </span>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

function reportFile(report: CaseAnalysisReport) {
    const bytes = Uint8Array.from(atob(report.word_base64), (c) => c.charCodeAt(0));
    const stamp = report.created_at.replace(/\D/g, "").slice(0, 14);
    const name = report.mode === "analysis" ? "案件研判" : "文书本地核对";
    return new File([bytes], name + "（团队内部）-" + stamp + ".docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
}

export function CaseReport({
    projectId,
    report,
    onEdit,
    visible,
}: {
    projectId: string;
    report: CaseAnalysisReport;
    onEdit: () => void;
    visible: boolean;
}) {
    const t = useUiText();
    const { setProject } = useProjectWorkspace();
    const full = report.mode === "analysis";
    const [view, setView] = useState<View>(full ? "timeline" : "references");
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState<{ id: string; filename: string } | null>(null);
    const [error, setError] = useState("");
    const title = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (visible) title.current?.focus();
    }, [visible]);
    const { sources, draft, timeline, issues, findings, references } = report;
    const sections: { id: View; label: string; count: number }[] = [
        { id: "timeline", label: "Case timeline", count: timeline.length },
        { id: "issues", label: "Issues in dispute", count: issues.length },
    ];
    if (draft)
        sections.push(
            { id: "findings", label: "Draft review", count: findings.length },
            { id: "references", label: "Local checks", count: references.length },
        );
    sections.push({ id: "sources", label: "Originals read", count: sources.length });

    async function save() {
        if (saving || saved) return;
        setSaving(true);
        setError("");
        try {
            const document = await uploadProjectDocument(projectId, reportFile(report));
            setSaved({ id: document.id, filename: document.filename });
            setProject((current) => {
                if (
                    current?.id !== projectId ||
                    current.documents?.some((item) => item.id === document.id)
                )
                    return current;
                return { ...current, documents: [document, ...(current.documents ?? [])] };
            });
        } catch (cause) {
            setError(
                userFacingApiError(
                    cause,
                    "Could not save the report. You can still download Word.",
                ),
            );
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="space-y-4 wrap-anywhere">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 ref={title} tabIndex={-1} className="text-lg font-medium">
                        {t(full ? "Internal case report" : "Local checks")}
                    </h2>
                    <p className="mt-1 text-muted-foreground">
                        {new Date(report.created_at).toLocaleString()} ·{" "}
                        {t("Law as of {0}", report.as_of ?? t("Current library edition"))}
                    </p>
                    {draft && (
                        <p>
                            {draft.filename || t("Pasted text")}{" "}
                            {draft.version_number && "V" + draft.version_number}
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    <TextButtonUI onClick={onEdit} disabled={saving}>
                        {t("Change inputs")}
                    </TextButtonUI>
                    <PillButtonUI
                        tone="white"
                        size="normal"
                        onClick={() => {
                            const file = reportFile(report);
                            downloadBlob(file, file.name);
                        }}
                    >
                        <Download aria-hidden className="size-4" />
                        {t("Download Word")}
                    </PillButtonUI>
                    <PillButtonUI
                        tone="black"
                        size="normal"
                        loading={saving}
                        disabled={!!saved}
                        onClick={() => void save()}
                    >
                        <FolderPlus aria-hidden className="size-4" />
                        {t(saved ? "Saved to project" : "Save to project")}
                    </PillButtonUI>
                </div>
            </div>
            {error && (
                <p role="alert" className="text-destructive">
                    {t(error)}
                </p>
            )}
            <p role="status" className="text-muted-foreground">
                {saved ? (
                    <a
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-4"
                        href={`/projects/${encodeURIComponent(projectId)}/evidence?view=reports&report=${encodeURIComponent(saved.id)}`}
                    >
                        {t("Saved as {0}", saved.filename)}
                        <ExternalLink aria-hidden className="ml-1 inline size-3.5" />
                    </a>
                ) : (
                    t(
                        "This report is temporary. Save it to the project for the team or download a copy.",
                    )
                )}
            </p>
            {full && (
                <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label={t("Report sections")}
                >
                    {sections.map(({ id, label, count }) => (
                        <TabPillButtonUI key={id} active={view === id} onClick={() => setView(id)}>
                            {t(label)} {count}
                        </TabPillButtonUI>
                    ))}
                </div>
            )}
            {view === "timeline" && (
                <ol className="divide-y divide-border border-t border-border">
                    {!timeline.length && (
                        <li className="py-3">{t("No events identified in these materials.")}</li>
                    )}
                    {timeline.map((event, index) => (
                        <li className="grid gap-2 py-4 md:grid-cols-[10rem_1fr]" key={index}>
                            <div className="flex flex-wrap items-baseline gap-2 md:block">
                                <p className="font-medium tabular-nums">
                                    {event.date || t("Date unknown")}
                                </p>
                                <p className="text-muted-foreground">{t(statuses[event.status])}</p>
                                {event.date && !event.date_matched && (
                                    <p className="text-destructive">{t("Verify date")}</p>
                                )}
                            </div>
                            <div className="min-w-0 space-y-2">
                                <p className="text-base">{event.fact}</p>
                                <Sources
                                    citations={event.citations}
                                    originals={sources}
                                    projectId={projectId}
                                />
                            </div>
                        </li>
                    ))}
                </ol>
            )}
            {view === "issues" && (
                <div className="divide-y divide-border border-t border-border">
                    {!issues.length && (
                        <p className="py-3">{t("No dispute identified in these materials.")}</p>
                    )}
                    {issues.map((issue, index) => (
                        <article key={index} className="space-y-3 py-4">
                            <h3 className="text-base font-medium">{issue.question}</h3>
                            <dl className="grid gap-3 md:grid-cols-2">
                                <div>
                                    <dt className="mb-1 text-muted-foreground">{t("Claim")}</dt>
                                    <dd>{issue.claim}</dd>
                                </div>
                                <div>
                                    <dt className="mb-1 text-muted-foreground">{t("Defense")}</dt>
                                    <dd>{issue.defense}</dd>
                                </div>
                            </dl>
                            <Sources
                                citations={issue.citations}
                                originals={sources}
                                projectId={projectId}
                            />
                            {issue.authorities.map((law, n) => (
                                <Authority item={law} key={n} />
                            ))}
                            {issue.gaps.length > 0 && (
                                <div>
                                    <h4 className="font-medium">{t("Evidence gaps")}</h4>
                                    <ul className="list-disc space-y-1 pl-5">
                                        {issue.gaps.map((gap, n) => (
                                            <li key={n}>{gap}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            <p>
                                {t("Next action")} · {issue.next_step}
                            </p>
                        </article>
                    ))}
                </div>
            )}
            {view === "findings" && (
                <div className="divide-y divide-border">
                    <p className="pb-3">
                        {t("Checks reported by the model")} ·{" "}
                        {report.checked.map((check) => t(checkNames[check])).join(" / ") ||
                            t("To verify")}
                    </p>
                    {!findings.length && (
                        <p className="py-3">
                            {t("No specific findings reported. Review the draft manually.")}
                        </p>
                    )}
                    {findings.map((finding, index) => (
                        <article key={index} className="space-y-2 py-4">
                            <h3 className="font-medium">
                                {t(checkNames[finding.category])} · {finding.problem}
                            </h3>
                            <blockquote className="whitespace-pre-wrap rounded-lg bg-app-surface-active p-3">
                                {finding.passage || t("Locate the draft passage manually.")}
                            </blockquote>
                            <p>
                                {t("Suggested revision")} · {finding.suggestion}
                            </p>
                            {finding.citations.length > 0 && (
                                <Sources
                                    citations={finding.citations}
                                    originals={sources}
                                    projectId={projectId}
                                />
                            )}
                            {finding.authorities.map((item, n) => (
                                <Authority item={item} key={n} />
                            ))}
                        </article>
                    ))}
                </div>
            )}
            {view === "references" && (
                <>
                    {draft?.visual && (
                        <p>{t("Local checks cover selectable text. Inspect images manually.")}</p>
                    )}
                    {!references.length && (
                        <p>
                            {t(
                                "No explicit references, supported equations or invalid dates found.",
                            )}
                        </p>
                    )}
                    <ul className="divide-y divide-border border-t border-border">
                        {references.map((ref, index) => (
                            <li className="py-3" key={index}>
                                {ref.kind === "law" && <Authority item={ref.authority} />}
                                {ref.kind === "evidence" && (
                                    <EvidenceReference projectId={projectId} item={ref} />
                                )}
                                {ref.kind === "invalid_date" && (
                                    <p className="text-destructive">
                                        {ref.literal} · {t("Invalid calendar date")}
                                    </p>
                                )}
                                {ref.kind === "calculation" && (
                                    <p className={ref.matches ? undefined : "text-destructive"}>
                                        {ref.literal} ·{" "}
                                        {ref.matches
                                            ? t("Calculation matches")
                                            : t("Recalculated total: CNY {0}", ref.expected)}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {view === "sources" && (
                <ul className="divide-y divide-border border-t border-border">
                    {sources.map((item) => (
                        <li key={item.id} className="flex flex-wrap justify-between gap-2 py-3">
                            <a
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline underline-offset-4"
                                href={sourceLink(projectId, item.id)}
                            >
                                <EvidenceTitle item={item} />
                            </a>
                            <span className="text-muted-foreground">
                                {t(
                                    {
                                        text: "Extracted text",
                                        visual: "Visual original",
                                        mixed: "Text and original",
                                    }[item.input],
                                )}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
