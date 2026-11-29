"use client";

import { useUiText } from "@/app/i18n/uiLanguage";
import { useState } from "react";
import Link from "next/link";
import { ClipboardCheck, Waypoints } from "lucide-react";
import { playbookPath } from "../playbooks/PlaybookTable";
import { VersionChip } from "../shared/VersionChip";
import { FileTypeIcon } from "../shared/FileTypeIcon";
import type { MessageFile } from "../shared/types";
import { LIQUID_GLASS_FLAT_CLASS, ExcerptModalUI, ExcerptPillUI } from "@mike/ui";
import {
    parseExcerpts,
    type MessageExcerpt,
} from "@mike/client";

interface Props {
    content: string;
    files?: MessageFile[];
    workflow?: { id: string; title: string };
    /** The playbook this message ran; its pill links to the playbook. */
    playbook?: { id: string; title: string };
    onFileClick?: (file: MessageFile) => void;
    onFileEvidence?: (file: MessageFile) => void;
    /** Reveals the workflow this message ran, in the workflow modal. */
    onWorkflowClick?: (workflow: { id: string; title: string }) => void;
}

export function UserMessage({
    content,
    files,
    workflow,
    playbook,
    onFileClick,
    onFileEvidence,
    onWorkflowClick,
}: Props) {
    const tUi = useUiText();
    const hasFiles = files && files.length > 0;
    // Passages quoted from an earlier response travel as leading blockquotes;
    // here they are pills that open the passage, as in the composer.
    const { excerpts, body } = parseExcerpts(content);
    const [openExcerpt, setOpenExcerpt] = useState<MessageExcerpt | null>(
        null,
    );

    return (
        <div className="w-full flex justify-end">
            <div className="max-w-[80%] bg-gray-100 rounded-xl px-4 py-3">
                {body && (
                    <p className="text-sm text-gray-900 whitespace-pre-wrap">
                        {body}
                    </p>
                )}
                {(workflow || playbook || hasFiles || excerpts.length > 0) && (
                    <div
                        className={`flex flex-wrap justify-end gap-1.5 ${body ? "mt-3" : ""}`}
                    >
                        {excerpts.map((excerpt, i) => (
                            <ExcerptPillUI
                                key={`excerpt-${i}`}
                                excerpt={excerpt}
                                onOpen={() => setOpenExcerpt(excerpt)}
                            />
                        ))}
                        {workflow && (
                            <div className="inline-flex items-center gap-1 pl-2 pr-2.5 py-0.5 rounded-full text-xs bg-blue-600 text-white shadow border border-blue-600">
                                {onWorkflowClick ? (
                                    <button
                                        type="button"
                                        onClick={() => onWorkflowClick(workflow)}
                                        aria-label={tUi("Open workflow {0}", workflow.title)}
                                        className="inline-flex min-w-0 items-center gap-1 rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                                    >
                                        <Waypoints className="h-2.5 w-2.5 shrink-0" />
                                        <span className="max-w-[140px] truncate">
                                            {workflow.title}
                                        </span>
                                    </button>
                                ) : (
                                    <>
                                        <Waypoints className="h-2.5 w-2.5 shrink-0" />
                                        <span className="max-w-[140px] truncate">
                                            {workflow.title}
                                        </span>
                                    </>
                                )}
                            </div>
                        )}
                        {playbook && (
                            <Link
                                href={playbookPath(playbook.id)}
                                aria-label={tUi("Open playbook {0}", playbook.title)}
                                className="inline-flex min-w-0 items-center gap-1 rounded-full border border-slate-700 bg-slate-700 py-0.5 pl-2 pr-2.5 text-xs text-white shadow transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                            >
                                <ClipboardCheck className="h-2.5 w-2.5 shrink-0" />
                                <span className="max-w-[140px] truncate">
                                    {playbook.title}
                                </span>
                            </Link>
                        )}
                        {hasFiles &&
                            files.map((f, i) => {
                                const name = f.version_number ? `${f.filename} V${f.version_number}` : f.filename;
                                const className =
                                    `inline-flex items-center gap-1 rounded-[10px] py-0.5 pl-2 pr-2.5 text-xs text-gray-800 ${LIQUID_GLASS_FLAT_CLASS}`;
                                const fileContent = (
                                    <>
                                        <FileTypeIcon
                                            fileType={f.filename}
                                            className="h-2.5 w-2.5"
                                        />
                                        <span className="max-w-[140px] truncate">
                                            {f.filename}
                                        </span>
                                        <VersionChip n={f.version_number} size="sm" />
                                    </>
                                );
                                return f.document_id && onFileClick ? (
                                    <span
                                        key={i}
                                        className="inline-flex flex-wrap items-center gap-1"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => onFileClick(f)}
                                            aria-label={tUi("Open {0}", name)}
                                            className={`${className} cursor-pointer transition-colors hover:bg-white/80`}
                                        >
                                            {fileContent}
                                        </button>
                                        {onFileEvidence && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    onFileEvidence(f)
                                                }
                                                aria-label={tUi(
                                                    "File {0} in this project",
                                                    name,
                                                )}
                                                className="rounded px-1.5 py-1 text-xs text-foreground underline underline-offset-2 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
                                            >
                                                {tUi("File in this project")}
                                            </button>
                                        )}
                                    </span>
                                ) : (
                                    <div key={i} className={className}>
                                        {fileContent}
                                    </div>
                                );
                            })}
                    </div>
                )}
            </div>
            <ExcerptModalUI
                excerpt={openExcerpt}
                onClose={() => setOpenExcerpt(null)}
            />
        </div>
    );
}
