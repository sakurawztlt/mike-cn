"use client";

import { useEffect, useRef, useState } from "react";
import type {
    CaseAnalysisReport,
    CaseAnalysisRequest,
    ProjectEvidenceDirectory,
    ProjectEvidenceItem,
} from "@mike/contracts";
import { PillButtonUI, TabPillButtonUI, TextButtonUI } from "@mike/ui";
import { ListChecks, SearchCheck } from "lucide-react";
import { useConfiguredModels } from "@/app/hooks/useConfiguredModels";
import { useUiText } from "@/app/i18n/uiLanguage";
import {
    analyzeProjectCase,
    getProject,
    getProjectEvidence,
    MikeApiError,
} from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { ModalTextarea } from "../modals/ModalTextarea";
import type { Document } from "../shared/types";
import { FileTypeIcon } from "../shared/FileTypeIcon";
import { FormTextInput, FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";
import { SelectionCheckbox } from "../ui/selection-checkbox";
import { EvidenceTitle } from "./EvidenceSummary";
import { useProjectWorkspace } from "./ProjectWorkspace";
import { CaseReport } from "./CaseReport";

type Props = {
    projectId: string;
    items: ProjectEvidenceItem[];
    initialSelection: ProjectEvidenceItem[];
    initialLawDate?: string | null;
    documents: Document[];
    onDirectoryLoaded: (data: ProjectEvidenceDirectory) => void;
};

function availableIds(items: ProjectEvidenceItem[]) {
    return items.filter((item) => item.availability === "available").map((item) => item.id);
}

export function ProjectCaseAnalysis({
    projectId,
    items,
    initialSelection,
    initialLawDate,
    documents,
    onDirectoryLoaded,
}: Props) {
    const t = useUiText();
    const { setProject } = useProjectWorkspace();
    const configured = useConfiguredModels();
    const [model, setModel] = useState("");
    const [checked, setChecked] = useState(() => new Set(availableIds(initialSelection)));
    const [focus, setFocus] = useState("");
    const [date, setDate] = useState(initialLawDate ?? "");
    const [draftKind, setDraftKind] = useState<"text" | "file">("text");
    const [text, setText] = useState("");
    const [fileId, setFileId] = useState("");
    const [report, setReport] = useState<CaseAnalysisReport | null>(null);
    const [editing, setEditing] = useState(true);
    const [error, setError] = useState("");
    const [pending, setPending] = useState<CaseAnalysisRequest["mode"] | "refresh" | null>(null);
    const [stale, setStale] = useState(false);
    const [notice, setNotice] = useState(
        initialLawDate === undefined
            ? ""
            : "Reused the available report sources and law date. Review the selection and provide any draft again.",
    );
    const active = useRef<AbortController | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const docs = documents.filter((doc) => doc.current_version_id && doc.status === "ready");
    const file = docs.find((doc) => doc.id === fileId);
    const available = availableIds(items);
    const chosen = items.filter((item) => checked.has(item.id));
    const hasDraft = draftKind === "file" ? !!file : !!text.trim();
    const tooLong = draftKind === "text" && text.length > 40000;
    const busy = pending !== null;
    const selectedModel = model || (configured.length === 1 ? configured[0].id : undefined);

    useEffect(() => () => active.current?.abort(), []);
    useEffect(() => {
        if (editing && report) heading.current?.focus();
    }, [editing, report]);

    function toggle(id: string) {
        const next = new Set(checked);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setChecked(next);
    }

    async function refresh(signal: AbortSignal) {
        const [directory, project] = await Promise.all([
            getProjectEvidence(projectId, signal),
            getProject(projectId),
        ]);
        if (signal.aborted) return;
        const revisions = new Map(chosen.map((item) => [item.id, item.updated_at]));
        setChecked(
            new Set(
                directory.items
                    .filter(
                        (item) =>
                            item.availability === "available" &&
                            revisions.get(item.id) === item.updated_at,
                    )
                    .map((item) => item.id),
            ),
        );
        setFileId("");
        setProject(project);
        onDirectoryLoaded(directory);
        setStale(false);
        setNotice("Selection refreshed. Confirm changed entries and reselect any draft file.");
    }

    async function run(mode: CaseAnalysisRequest["mode"] | "refresh") {
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        const { signal } = controller;
        setPending(mode);
        setError("");
        setNotice("");
        try {
            if (mode === "refresh") {
                await refresh(signal);
                return;
            }
            const request: CaseAnalysisRequest = {
                mode,
                items:
                    mode === "analysis"
                        ? chosen.map(({ id, updated_at }) => ({ id, updated_at }))
                        : [],
                as_of: date || undefined,
                focus: mode === "analysis" ? focus.trim() || undefined : undefined,
                model: mode === "analysis" ? selectedModel : undefined,
            };
            if (draftKind === "file" && file?.current_version_id) {
                request.draft = {
                    kind: "file",
                    document_id: file.id,
                    version_id: file.current_version_id,
                    content_sha256: file.content_sha256,
                };
            } else if (draftKind === "text" && text.trim()) {
                request.draft = { kind: "text", text };
            }
            const result = await analyzeProjectCase(projectId, request, signal);
            if (signal.aborted) return;
            setReport(result);
            setEditing(false);
        } catch (cause) {
            if (signal.aborted) return;
            if (cause instanceof MikeApiError && (cause.status === 409 || cause.status === 404))
                setStale(true);
            setError(
                userFacingApiError(
                    cause,
                    "Case review failed. Your selection and draft are still here.",
                ),
            );
        } finally {
            if (active.current === controller) {
                active.current = null;
                setPending(null);
            }
        }
    }

    const all = available.length > 0 && available.length === checked.size;
    return (
        <div className="mx-auto w-full max-w-6xl space-y-4 pb-4 text-sm">
            {report && (
                <div hidden={editing}>
                    <CaseReport
                        key={report.created_at}
                        projectId={projectId}
                        report={report}
                        visible={!editing}
                        onEdit={() => setEditing(true)}
                    />
                </div>
            )}
            {editing && (
                <>
                    <div className="grid gap-6 lg:grid-cols-2">
                        <section className="min-w-0 space-y-3">
                            <h2 ref={heading} tabIndex={-1} className="text-base font-medium">
                                {t("Evidence for analysis")} · {chosen.length} / {items.length}
                            </h2>
                            {available.length ? (
                                <label className="flex w-fit cursor-pointer items-center gap-2 [&_input]:size-4">
                                    <SelectionCheckbox
                                        label={t("Select all available")}
                                        checked={all}
                                        indeterminate={!all && checked.size > 0}
                                        disabled={busy}
                                        onChange={() => setChecked(new Set(all ? [] : available))}
                                    />
                                    {t("Select all available")}
                                </label>
                            ) : (
                                <p>
                                    {t(
                                        "File evidence in the directory to generate a case analysis.",
                                    )}
                                </p>
                            )}
                            {items.length > 0 && (
                                <ul className="max-h-72 divide-y divide-border overflow-y-auto border-y border-border lg:max-h-96">
                                    {items.map((item) => (
                                        <li key={item.id}>
                                            <label className="flex cursor-pointer items-start gap-2 px-1 py-3 [&_input]:mt-0.5 [&_input]:size-4">
                                                <SelectionCheckbox
                                                    label={t("Select evidence {0}", item.number)}
                                                    disabled={
                                                        busy || item.availability !== "available"
                                                    }
                                                    checked={checked.has(item.id)}
                                                    onChange={() => toggle(item.id)}
                                                />
                                                <FileTypeIcon
                                                    fileType={item.file_type}
                                                    className="mt-0.5 size-4"
                                                />
                                                <span className="min-w-0 space-y-1 wrap-anywhere">
                                                    <span className="block font-medium">
                                                        <EvidenceTitle item={item} />
                                                    </span>
                                                    {item.purpose && (
                                                        <span className="block text-muted-foreground">
                                                            {item.purpose}
                                                        </span>
                                                    )}
                                                    {item.availability !== "available" && (
                                                        <span className="block text-destructive">
                                                            {t("Check the filed edition")}
                                                        </span>
                                                    )}
                                                </span>
                                            </label>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {chosen.length > 24 && (
                                <p role="alert">{t("Select up to 24 entries per analysis.")}</p>
                            )}
                            <label className="block space-y-1">
                                <span>{t("Review focus (optional)")}</span>
                                <ModalTextarea
                                    value={focus}
                                    disabled={busy}
                                    maxLength={2000}
                                    className="resize-y text-base sm:text-sm"
                                    placeholder={t("Which terms or facts do the parties dispute?")}
                                    onChange={(event) => setFocus(event.target.value)}
                                />
                            </label>
                        </section>
                        <section className="min-w-0 space-y-3">
                            <h2 className="text-base font-medium">
                                {t("Draft to review (optional)")}
                            </h2>
                            <div className="flex flex-wrap gap-2">
                                <TabPillButtonUI
                                    active={draftKind === "text"}
                                    disabled={busy}
                                    onClick={() => setDraftKind("text")}
                                >
                                    {t("Paste text")}
                                </TabPillButtonUI>
                                <TabPillButtonUI
                                    active={draftKind === "file"}
                                    disabled={busy}
                                    onClick={() => setDraftKind("file")}
                                >
                                    {t("Project file")}
                                </TabPillButtonUI>
                            </div>
                            {draftKind === "text" ? (
                                <ModalTextarea
                                    className="min-h-44 resize-y text-base sm:text-sm"
                                    aria-label={t("Draft text")}
                                    placeholder={t(
                                        "Paste a draft to check amounts, dates, statutes and evidence references.",
                                    )}
                                    value={text}
                                    disabled={busy}
                                    onChange={(event) => setText(event.target.value)}
                                />
                            ) : (
                                <select
                                    aria-label={t("Draft file")}
                                    value={file?.id ?? ""}
                                    disabled={busy}
                                    className={
                                        FORM_CONTROL_GLASS_CLASS +
                                        " h-10 max-w-full text-base sm:text-sm"
                                    }
                                    onChange={(event) => setFileId(event.target.value)}
                                >
                                    <option value="">{t("Select a document")}</option>
                                    {docs.map((doc) => (
                                        <option value={doc.id} key={doc.id}>
                                            {doc.filename}
                                            {doc.active_version_number
                                                ? " V" + doc.active_version_number
                                                : ""}
                                        </option>
                                    ))}
                                </select>
                            )}
                            {tooLong && (
                                <p role="alert">
                                    {t(
                                        "The draft exceeds 40,000 characters. Use a shorter passage.",
                                    )}
                                </p>
                            )}
                            <label className="block max-w-full space-y-1">
                                <span>{t("Law as of (optional)")}</span>
                                <FormTextInput
                                    type="date"
                                    value={date}
                                    disabled={busy}
                                    className="block min-w-0 max-w-full text-base sm:text-sm"
                                    onChange={(event) => setDate(event.target.value)}
                                />
                            </label>
                            <p className="text-muted-foreground">
                                {t(
                                    "Check evidence numbers, statute citations, explicit CNY equations and invalid dates without calling AI.",
                                )}
                            </p>
                            <PillButtonUI
                                tone="white"
                                size="normal"
                                disabled={busy || stale || !hasDraft || tooLong}
                                loading={pending === "references"}
                                onClick={() => void run("references")}
                            >
                                <SearchCheck className="size-4" aria-hidden />
                                {t("Check draft locally")}
                            </PillButtonUI>
                        </section>
                    </div>
                    <div className="space-y-3 border-t border-border py-4">
                        {notice && <p role="status">{t(notice)}</p>}
                        {error && (
                            <p role="alert" className="text-destructive">
                                {t(error)}
                            </p>
                        )}
                        {configured.length > 1 && (
                            <select
                                aria-label={t("Analysis model")}
                                className={FORM_CONTROL_GLASS_CLASS + " h-10 max-w-sm"}
                                disabled={busy}
                                value={model}
                                onChange={(event) => setModel(event.target.value)}
                            >
                                <option value="">{t("Use last chat model")}</option>
                                {configured.map((option) => (
                                    <option value={option.id} key={option.id}>
                                        {option.label}
                                    </option>
                                ))}
                            </select>
                        )}
                        <p className="text-muted-foreground">
                            {configured.length === 1 && (
                                <span className="font-medium">{configured[0].label} · </span>
                            )}
                            {t(
                                "AI analysis uses the selected originals and any draft to build a timeline, identify disputes and review the draft.",
                            )}
                        </p>
                        <div className="flex flex-wrap items-center gap-3">
                            {stale ? (
                                <PillButtonUI
                                    tone="black"
                                    size="normal"
                                    loading={pending === "refresh"}
                                    onClick={() => void run("refresh")}
                                >
                                    {t("Refresh and review")}
                                </PillButtonUI>
                            ) : (
                                <PillButtonUI
                                    tone="black"
                                    size="normal"
                                    loading={pending === "analysis"}
                                    disabled={
                                        busy ||
                                        !chosen.length ||
                                        chosen.length > 24 ||
                                        tooLong ||
                                        (draftKind === "file" && !file)
                                    }
                                    onClick={() => void run("analysis")}
                                >
                                    <ListChecks className="size-4" aria-hidden />
                                    {t("Analyze case")}
                                </PillButtonUI>
                            )}
                            {busy && (
                                <>
                                    <span role="status">
                                        {t(
                                            pending === "analysis"
                                                ? "Reviewing the selected originals…"
                                                : "Loading…",
                                        )}
                                    </span>
                                    <TextButtonUI
                                        onClick={() => {
                                            active.current?.abort();
                                            active.current = null;
                                            setPending(null);
                                        }}
                                    >
                                        {t("Cancel")}
                                    </TextButtonUI>
                                </>
                            )}
                            {report && !busy && (
                                <TextButtonUI onClick={() => setEditing(false)}>
                                    {t("View last report")}
                                </TextButtonUI>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
