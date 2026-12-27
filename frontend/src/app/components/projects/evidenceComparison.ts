import type { ComparisonDocument, EvidenceComparison, ProjectEvidenceItem } from "@mike/contracts";
import { diffTokens, type DiffSegment } from "@/app/lib/wordDiff";

export function comparisonUrl(projectId: string, before?: string, after?: string) {
    const params = new URLSearchParams({ view: "compare" });
    if (before) params.set("before", before);
    if (after) params.set("after", after);
    return `/projects/${encodeURIComponent(projectId)}/evidence?${params}`;
}

type Paragraph = { text: string; page?: number; position: number };

export type EvidenceChange = {
    before?: Paragraph;
    after?: Paragraph;
    numeric: boolean;
};

export function alternateEdition(item: ProjectEvidenceItem, items: ProjectEvidenceItem[]) {
    if (!item.document_id || !item.version_id || item.availability !== "available")
        return undefined;
    if (item.current_version_id && item.current_version_id !== item.version_id) {
        const current = items.find(
            (entry) =>
                entry.document_id === item.document_id &&
                entry.version_id === item.current_version_id,
        );
        if (!current) return "current";
        return current.availability === "available" ? current : undefined;
    }
    const siblings = items.filter(
        (candidate) =>
            candidate.document_id === item.document_id &&
            candidate.version_id !== item.version_id &&
            candidate.availability === "available",
    );
    return siblings.sort((a, b) => (b.version_number ?? 0) - (a.version_number ?? 0))[0];
}

// Preserve party wording. Only disregard whitespace between CJK glyphs and
// compatibility radicals that PDF fonts sometimes use for everyday characters.
function comparable(text: string) {
    return text
        .replace(/[\u2f00-\u2fd5]/gu, (char) => char.normalize("NFKC"))
        .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "")
        .replace(/\s+/gu, " ");
}

function paragraphs(document: ComparisonDocument) {
    const result: Paragraph[] = [];
    document.pages?.forEach((page, index) => {
        page.split(/\r?\n/u).forEach((line, paragraph) => {
            for (const sentence of line.split(/(?<=[。！？；])/u)) {
                const text = sentence.trim();
                if (!text) continue;
                result.push({
                    text,
                    page: document.file_type === "pdf" ? index + 1 : undefined,
                    position: paragraph + 1,
                });
            }
        });
    });
    return result;
}

// Keep a changed amount, decimal fraction or percentage together, even when
// both editions share most digits. Chinese prose has no word separators.
const digits = /[+\-−]?\p{Nd}+(?:[,，.．]\p{Nd}+)*[%％‰]?/u.source;
const written =
    /[负負]?[零〇一二两三四五六七八九十百千万亿壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬億]{1,36}/u.source;
// A unit can change a contract even when the figures stay the same. Only
// count written numerals with an explicit unit, so 一方 is not a quantity.
const unit =
    /(?:[十百千万亿萬億]{0,4}[元圆圓]|[万亿萬億角分]|个?(?:工作日|自然日|小时|月)|[年月日天周])/u
        .source;
const quantity = new RegExp(digits + "(?:\\s*" + unit + ")?|" + written + "\\s*" + unit, "gu");
const token = new RegExp(digits + "|" + written + "(?=\\s*" + unit + ")|[A-Za-z]+|\\s+|.", "gu");

// Trim common ends before allocating a comparison table, both for whole
// documents and for long clauses with a small change in the middle.
function changedRange(a: string[], b: string[]) {
    let start = 0;
    let endA = a.length;
    let endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (start < endA && start < endB && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }
    return { start, endA, endB };
}

export function changedWords(change: EvidenceChange): DiffSegment[] {
    const parts = (value: string) => value.match(token) ?? [];
    const a = parts(change.before?.text ?? "");
    const b = parts(change.after?.text ?? "");
    const { start, endA, endB } = changedRange(a, b);
    const changes = diffTokens(a.slice(start, endA), b.slice(start, endB));
    if (start) changes.unshift({ type: "equal", text: a.slice(0, start).join("") });
    if (endA < a.length) changes.push({ type: "equal", text: a.slice(endA).join("") });
    return changes;
}

function numbers(line?: Paragraph) {
    if (!line) return "";
    const matches = comparable(line.text).match(quantity) ?? [];
    return matches.map((value) => value.replace(/\s/g, "")).join(" ");
}

export function evidenceChanges(pair: EvidenceComparison): EvidenceChange[] {
    const left = paragraphs(pair.before);
    const right = paragraphs(pair.after);
    const changes: EvidenceChange[] = [];
    const a = left.map((line) => comparable(line.text) + "\n");
    const b = right.map((line) => comparable(line.text) + "\n");
    const { start, endA, endB } = changedRange(a, b);
    let i = start;
    let j = start;

    function flush(stopA: number, stopB: number) {
        while (i < stopA || j < stopB) {
            const before = i < stopA ? left[i++] : undefined;
            const after = j < stopB ? right[j++] : undefined;
            if (before && after && comparable(before.text) === comparable(after.text)) continue;
            changes.push({ before, after, numeric: numbers(before) !== numbers(after) });
        }
    }

    function align(stopA: number, stopB: number) {
        let nextA = i;
        let nextB = j;
        for (const segment of diffTokens(a.slice(i, stopA), b.slice(j, stopB))) {
            // Each comparison unit represents one paragraph and has one newline.
            const count = segment.text.split("\n").length - 1;
            if (segment.type === "equal") {
                flush(nextA, nextB);
                nextA += count;
                nextB += count;
                i = nextA;
                j = nextB;
            } else if (segment.type === "removed") nextA += count;
            else nextB += count;
        }
        flush(stopA, stopB);
    }

    // For large contracts, partition the comparison at unique shared clauses.
    // Repeated headers must never anchor an unrelated page to one another.
    if ((endA - i) * (endB - j) > 400_000) {
        const unique = (lines: string[]) => {
            const indexes = new Map<string, number>();
            lines.forEach((line, n) => indexes.set(line, indexes.has(line) ? -1 : n));
            return indexes;
        };
        const oldPositions = unique(a);
        const newPositions = unique(b);
        for (let n = i; n < endA; n++) {
            const target = newPositions.get(a[n]);
            if (oldPositions.get(a[n]) !== n || target == null || target < j || target >= endB)
                continue;
            align(n, target);
            i++;
            j++;
        }
    }
    align(endA, endB);
    return changes;
}
