"use client";

import { useEffect, useRef, useState } from "react";
import type {
    ProjectEvidenceDirectory,
    ProjectEvidenceExport,
    ProjectEvidenceItem,
} from "@mike/contracts";
import { TabPillButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { downloadEvidenceExport, getProjectEvidence, MikeApiError } from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { Modal } from "../modals/Modal";
import { SelectionCheckbox } from "../ui/selection-checkbox";
import { EvidenceNotes, EvidenceTitle } from "./EvidenceSummary";
import { reviewEvidence } from "./evidenceReview";

export function EvidenceExportDialog({
    projectId,
    initialItems,
    total,
    onDirectoryLoaded,
    onClose,
}: {
    projectId: string;
    initialItems: ProjectEvidenceItem[];
    total: number;
    onDirectoryLoaded: (data: ProjectEvidenceDirectory) => void;
    onClose: () => void;
}) {
    const t = useUiText();
    const [audience, setAudience] = useState<ProjectEvidenceExport["audience"]>("client");
    const team = audience === "team";
    const [includeOriginals, setIncludeOriginals] = useState(false);
    const [items, setItems] = useState(initialItems);
    const [checked, setChecked] = useState(() => new Set(initialItems.map((item) => item.id)));
    const [updated, setUpdated] = useState<Set<string> | null>(null);
    const [stale, setStale] = useState(false);
    const [busy, setBusy] = useState(false);
    const inFlight = useRef<AbortController | null>(null);
    useEffect(() => () => inFlight.current?.abort(), []);
    const [error, setError] = useState("");
    const chosen = items.filter((item) => checked.has(item.id));
    const { groups } = reviewEvidence(chosen, "", "all");
    const allChecked = items.length > 0 && checked.size === items.length;
    const cannotBundle = includeOriginals && groups.unavailable.length > 0;

    function toggle(id: string) {
        setError("");
        const next = new Set(checked);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setChecked(next);
    }

    async function refresh(signal: AbortSignal) {
        const latest = await getProjectEvidence(projectId, signal);
        if (signal.aborted) return;
        onDirectoryLoaded(latest);
        // A refresh must never add another file to a reviewed selection.
        const previous = new Map(items.map((item) => [item.id, item]));
        const remaining = latest.items.filter((item) => previous.has(item.id));
        const changed = new Set<string>();
        const keep = new Set<string>();
        for (const item of remaining) {
            const old = previous.get(item.id);
            if (old?.updated_at !== item.updated_at || old.availability !== item.availability)
                changed.add(item.id);
            else if (checked.has(item.id)) keep.add(item.id);
        }
        setItems(remaining);
        setChecked(keep);
        setUpdated(changed);
        setStale(false);
    }

    async function submit() {
        if (inFlight.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        inFlight.current = controller;
        setBusy(true);
        setError("");
        try {
            if (stale) {
                await refresh(signal);
                return;
            }
            const blob = await downloadEvidenceExport(
                projectId,
                audience,
                chosen,
                includeOriginals,
                signal,
            );
            if (signal.aborted) return;
            const name = includeOriginals
                ? t(team ? "Evidence package (team).zip" : "Evidence package (client).zip")
                : t(team ? "Evidence directory (team).docx" : "Evidence directory (client).docx");
            downloadBlob(blob, name);
            onClose();
        } catch (cause) {
            if (signal.aborted) return;
            if (cause instanceof MikeApiError && cause.status === 409) {
                setStale(true);
            } else {
                setError(userFacingApiError(cause, "Could not download the directory. Try again."));
            }
        } finally {
            inFlight.current = null;
            setBusy(false);
        }
    }

    function cancel() {
        inFlight.current?.abort();
        onClose();
    }

    return (
        <Modal
            open
            className="bg-app-surface!"
            breadcrumbs={[t("Review evidence export")]}
            onClose={cancel}
            cancelAction={{ label: t("Cancel"), onClick: cancel }}
            primaryAction={{
                label: busy
                    ? t("Loading…")
                    : stale
                      ? t("Refresh and review")
                      : t(
                            includeOriginals ? "Download ZIP ({0})" : "Download Word ({0})",
                            chosen.length,
                        ),
                disabled: busy || (!stale && (!chosen.length || cannotBundle)),
                "aria-busy": busy,
                onClick: () => void submit(),
            }}
        >
            <div data-modal-scroll className="min-h-0 flex-1 overflow-y-auto py-3 text-sm">
                <div
                    className="flex flex-wrap items-center gap-2"
                    role="group"
                    aria-label={t("Word edition")}
                >
                    <TabPillButtonUI
                        active={!team}
                        disabled={busy}
                        onClick={() => setAudience("client")}
                    >
                        {t("Client copy")}
                    </TabPillButtonUI>
                    <TabPillButtonUI
                        active={team}
                        disabled={busy}
                        onClick={() => setAudience("team")}
                    >
                        {t("Team copy")}
                    </TabPillButtonUI>
                    <label className="flex cursor-pointer items-center gap-2 py-1 sm:ml-auto [&_input]:size-4">
                        <SelectionCheckbox
                            label={t("Include originals (ZIP)")}
                            checked={includeOriginals}
                            disabled={busy}
                            onChange={() => {
                                setIncludeOriginals(!includeOriginals);
                                setError("");
                            }}
                        />
                        {t("Include originals (ZIP)")}
                    </label>
                </div>
                <p className="my-2">
                    {team
                        ? t(
                              "For the team only. Includes internal notes and links to available originals.",
                          )
                        : t(
                              "Includes evidence numbers, filenames, versions, locations and facts. Internal notes and links are omitted.",
                          )}
                </p>
                {includeOriginals && (
                    <p className="mb-1 text-muted-foreground">
                        {t(
                            "ZIP includes the Word directory and unmodified files, including any comments or tracked changes.",
                        )}
                    </p>
                )}
                {items.length > 0 && (
                    <label className="flex cursor-pointer flex-wrap items-center gap-2 py-2 font-medium [&_input]:size-4">
                        <SelectionCheckbox
                            label={t("Select all shown")}
                            checked={allChecked}
                            indeterminate={checked.size > 0 && !allChecked}
                            disabled={busy || stale}
                            onChange={() => {
                                setError("");
                                setChecked(new Set(allChecked ? [] : items.map((item) => item.id)));
                            }}
                        />
                        {t("Select all shown")}
                        <span className="text-muted-foreground">
                            {t("{0} shown of {1} in the directory", items.length, total)}
                        </span>
                    </label>
                )}
                <div
                    role="status"
                    className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground"
                >
                    {groups.missing.length > 0 && (
                        <span>{t("Awaiting materials: {0}", groups.missing.length)}</span>
                    )}
                    {groups.incomplete.length > 0 && (
                        <span>{t("Incomplete notes: {0}", groups.incomplete.length)}</span>
                    )}
                    {groups.unavailable.length > 0 && (
                        <span className="text-destructive">
                            {t("Check originals: {0}", groups.unavailable.length)}
                        </span>
                    )}
                    {updated && (
                        <p className="basis-full">
                            {t(
                                "Updated entries were unchecked. Removed entries: {0}.",
                                initialItems.length - items.length,
                            )}
                        </p>
                    )}
                </div>
                <ul className="divide-y divide-border border-y border-border">
                    {items.map((item) => (
                        <li key={item.id} className="space-y-1 py-3">
                            <label className="flex cursor-pointer items-start gap-2 [&_input]:mt-0.5 [&_input]:size-4">
                                <SelectionCheckbox
                                    label={t("Select evidence {0}", item.number)}
                                    checked={checked.has(item.id)}
                                    disabled={busy || stale}
                                    onChange={() => toggle(item.id)}
                                />
                                <span className="min-w-0 font-medium wrap-anywhere">
                                    <EvidenceTitle item={item} />
                                </span>
                            </label>
                            <div className="pl-6">
                                {updated?.has(item.id) && (
                                    <p className="font-medium">{t("Updated since preview")}</p>
                                )}
                                <EvidenceNotes item={item} team={team} />
                            </div>
                        </li>
                    ))}
                </ul>
            </div>
            {(error || stale || cannotBundle) && (
                <p role="alert" className="py-2 text-sm text-destructive">
                    {t(
                        error ||
                            (stale
                                ? "The selected evidence changed. Review the directory again."
                                : "Uncheck unavailable originals or download Word only."),
                    )}
                </p>
            )}
        </Modal>
    );
}
