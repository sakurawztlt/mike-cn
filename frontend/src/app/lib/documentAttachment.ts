import type { Document, PanelDocument } from "@/app/components/shared/types";

export function attachmentKey(document: Document): string {
    return `${document.id}:${document.current_version_id ?? ""}`;
}

/** An open preview can refer to a different edition and filename from the directory row. */
export function attachmentFromPreview(document: Document, preview?: PanelDocument): Document {
    if (!preview?.version_id || preview.document_id !== document.id) return document;
    const isCurrent = preview.version_id === document.current_version_id;
    return {
        ...document,
        filename: preview.title,
        file_type: isCurrent ? document.file_type : preview.type,
        current_version_id: preview.version_id,
        active_version_number: preview.version_number ??
            (isCurrent ? document.active_version_number : null),
    };
}
