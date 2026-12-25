import type { ProjectEvidenceItem } from "@mike/contracts";

export const evidenceFilters = [
    { id: "all", label: "All" },
    { id: "missing", label: "Material still needed" },
    { id: "incomplete", label: "Incomplete notes" },
    { id: "unavailable", label: "Check originals" },
] as const;

export type EvidenceFilter = (typeof evidenceFilters)[number]["id"];

function normalize(text: string) {
    return text.normalize("NFKC").toLowerCase();
}

export function reviewEvidence(
    items: ProjectEvidenceItem[],
    query: string,
    filter: EvidenceFilter,
) {
    const search = normalize(query).trim();
    const number = /^(?:#|证据|evidence\s*#?)\s*(\d+)$/.exec(search);
    const terms = search.split(/\s+/);
    const matching = search
        ? items.filter((item) => {
              if (number) return item.number === Number(number[1]);
              const text = normalize(
                  [
                      "证据" + item.number,
                      "Evidence " + item.number,
                      item.filename,
                      item.version_number == null ? "" : "V" + item.version_number,
                      item.purpose,
                      item.locator,
                      item.missing,
                  ].join("\n"),
              );
              return terms.every((term) => text.includes(term));
          })
        : items;

    // A material can both need annotations and have a missing original.
    const groups = {
        all: matching,
        missing: matching.filter((item) => item.missing.trim()),
        incomplete: matching.filter((item) => !item.purpose.trim() || !item.locator.trim()),
        unavailable: matching.filter((item) => item.availability !== "available"),
    };
    return { groups, visible: groups[filter] };
}
