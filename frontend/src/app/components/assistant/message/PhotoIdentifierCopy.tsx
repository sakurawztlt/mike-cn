import { useState } from "react";
import type { ExtraProps } from "react-markdown";
import { TextButtonUI } from "@mike/ui";
import { useUiText } from "@/app/i18n/uiLanguage";

/** Offer a search spelling alongside literal inline text, never inside a link or a code block. */
export function PhotoIdentifierCopy({ node }: ExtraProps) {
    const t = useUiText();
    const [feedback, setFeedback] = useState("");
    const spellings = new Set<string>();
    for (const child of node?.children ?? []) {
        if (child.type !== "element" || child.tagName !== "code") continue;
        const literal = child.children[0];
        if (child.children.length !== 1 || literal?.type !== "text") continue;
        const spelling = literal.value.replace(/[\u2010-\u2014]/gu, "-");
        if (spelling !== literal.value) spellings.add(spelling);
    }
    if (!spellings.size) return null;

    async function copy(spelling: string) {
        try {
            await navigator.clipboard.writeText(spelling);
            setFeedback(t("Copied"));
        } catch {
            setFeedback(t("Select and copy this search spelling: {0}", spelling));
        }
    }
    return (
        <span className="ml-1 inline-flex max-w-full flex-wrap items-center gap-1 align-baseline font-sans">
            {Array.from(spellings, (spelling) => (
                <TextButtonUI key={spelling} size="xs" className="h-auto whitespace-normal break-all" onClick={() => void copy(spelling)}>
                    {t("Copy as {0}", spelling)}
                </TextButtonUI>
            ))}
            {feedback && <span role="status" className="select-text text-xs text-muted-foreground">{feedback}</span>}
        </span>
    );
}
