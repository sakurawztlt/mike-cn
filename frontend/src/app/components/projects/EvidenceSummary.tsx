import type { ProjectEvidenceItem } from "@mike/contracts";
import { useUiText } from "@/app/i18n/uiLanguage";

export function EvidenceTitle({ item }: { item: Pick<ProjectEvidenceItem, "number" | "filename" | "version_number"> }) {
    const t = useUiText();
    return (
        <>
            {t("Evidence {0}", item.number)} · {item.filename}
            {item.version_number != null && ` V${item.version_number}`}
        </>
    );
}

export function EvidenceNotes({
    item,
    team = true,
}: {
    item: ProjectEvidenceItem;
    team?: boolean;
}) {
    const t = useUiText();
    const notes = [
        [t("Fact to prove"), item.purpose || t("Not annotated")],
        [t("Page or location"), item.locator || t("Not annotated")],
    ];
    if (team && item.missing) notes.push([t("Material still needed"), item.missing]);
    return (
        <dl className="grid min-w-0 gap-1 text-sm">
            {notes.map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-wrap gap-x-3">
                    <dt className="min-w-24 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 flex-1 basis-36 whitespace-pre-wrap wrap-anywhere">
                        {value}
                    </dd>
                </div>
            ))}
            {item.availability !== "available" && (
                <div className="text-destructive">
                    <dt className="sr-only">{t("Filed original")}</dt>
                    <dd>
                        {t(
                            item.availability === "changed"
                                ? "Filed edition changed"
                                : "Filed original unavailable",
                        )}
                    </dd>
                </div>
            )}
        </dl>
    );
}
