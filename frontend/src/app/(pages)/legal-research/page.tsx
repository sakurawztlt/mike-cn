"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import type { ChinaLegalCoverage, ChinaLegalSearchHit, ChinaLegalSearchResult, SourceDocument } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { CaseView } from "@/app/components/assistant/CaseView";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { PAGE_HEADER_TITLE_CLASS } from "@/app/components/shared/pageHeaderStyles";
import { SearchBar } from "@/app/components/ui/search-bar";
import { useUiText } from "@/app/i18n/uiLanguage";
import { getPanelDocument, searchChinaLegalLibrary } from "@/app/lib/mikeApi";

const kindLabels = { law: "Legislation", case: "Guiding cases" } as const;
const fieldClass = "h-10 min-w-0 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function ChinaLegalResearchPage() {
    const t = useUiText();
    const [kind, setKind] = useState<"law" | "case">("law");
    const [query, setQuery] = useState("");
    const [article, setArticle] = useState("");
    const [date, setDate] = useState("");
    const [results, setResults] = useState<ChinaLegalSearchResult | null>(null);
    const [failed, setFailed] = useState(false);
    const [searching, setSearching] = useState(false);
    const [selected, setSelected] = useState<ChinaLegalSearchHit | null>(null);
    const request = useRef<AbortController | null>(null);
    const searchInput = useRef<HTMLInputElement>(null);
    const lastResult = useRef<HTMLButtonElement | null>(null);

    useEffect(() => () => request.current?.abort(), []);

    async function search(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const text = query.trim();
        if (!text) return;
        const controller = new AbortController();
        request.current?.abort();
        request.current = controller;
        setSearching(true);
        setFailed(false);
        setResults(null);
        const lawFilter = kind === "law" && (article.trim() || date);
        try {
            const response = await searchChinaLegalLibrary({
                query: text,
                kind,
                ...(lawFilter && { law: text, article: article.trim(), as_of: date }),
            }, controller.signal);
            if (!controller.signal.aborted) setResults(response);
        } catch {
            if (!controller.signal.aborted) setFailed(true);
        } finally {
            if (!controller.signal.aborted) setSearching(false);
        }
    }

    function changeKind(next: "law" | "case") {
        if (next === kind) return;
        request.current?.abort();
        setKind(next);
        setResults(null);
        setFailed(false);
        setSearching(false);
        searchInput.current?.focus();
    }

    function returnToResults() {
        setSelected(null);
        requestAnimationFrame(() => lastResult.current?.focus());
    }

    return (
        <div className="flex h-full min-h-0 min-w-0 flex-col">
            <PageHeader shrink>
                <h1 className={PAGE_HEADER_TITLE_CLASS}>{t("China Legal Library")}</h1>
            </PageHeader>
            <div hidden={!!selected} className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto w-full max-w-4xl px-4 pb-8 pt-2 sm:px-7">
                    <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t("Source type")}>
                        {(Object.keys(kindLabels) as (keyof typeof kindLabels)[]).map((value) => (
                            <PillButtonUI key={value} type="button" tone={kind === value ? "black" : "white"}
                                aria-pressed={kind === value} onClick={() => changeKind(value)}>
                                {t(kindLabels[value])}
                            </PillButtonUI>
                        ))}
                    </div>
                    <form onSubmit={search} aria-busy={searching} className="space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <SearchBar ref={searchInput} value={query} onValueChange={setQuery} maxLength={200}
                                label={t(kind === "law" ? "Law name or keyword" : "Case title, topic, or number")}
                                placeholder={t(kind === "law" ? "Example: 公司法 or 注册资本" : "Example: 指导性案例230号")}
                                clearLabel={t("Clear search")} wrapperClassName="h-10 min-w-48 flex-1"
                                inputClassName="text-base placeholder:text-muted-foreground" />
                            <PillButtonUI type="submit" tone="black" size="normal" className="h-10" disabled={searching || !query.trim()}>{t("Search")}</PillButtonUI>
                        </div>
                        {kind === "law" && (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <label className="space-y-1 text-sm text-foreground">
                                    <span>{t("Article (optional)")}</span>
                                    <input className={fieldClass} maxLength={40} value={article} onChange={(e) => setArticle(e.target.value)}
                                        placeholder={t("Example: 第四十七条")} />
                                </label>
                                <label className="space-y-1 text-sm text-foreground">
                                    <span>{t("Applicable date (optional)")}</span>
                                    <input className={fieldClass} type="date" value={date} onChange={(e) => setDate(e.target.value)}
                                        min="0001-01-01" max="9999-12-31" />
                                </label>
                                <p className="sm:col-span-2 text-sm text-muted-foreground">
                                    {t("Enter the law name when looking up an article or a version by date.")}
                                </p>
                            </div>
                        )}
                    </form>

                    {searching && <p role="status" className="mt-6 text-sm text-muted-foreground">{t("Searching the library…")}</p>}
                    {failed && <p role="alert" className="mt-6 text-sm text-destructive">{t("The library could not be searched. Try again.")}</p>}
                    {results && (
                        <section className="mt-6" aria-label={t("Search results")}>
                            <Coverage coverage={results.coverage} />
                            <p role="status" className="mt-3 text-sm text-muted-foreground">
                                {results.hits.length === 0
                                    ? t("No matches in this library. Try a shorter keyword or check the coverage dates.")
                                    : results.hits.length === 1
                                        ? t("1 result shown")
                                        : t("{0} results shown", results.hits.length)}
                            </p>
                            <ul className="mt-2 divide-y divide-border border-y border-border">
                                {results.hits.map((hit) => (
                                    <li key={hit.kind === "legislation" ? `${hit.source_id}:${hit.article ?? ""}` : hit.source_id}>
                                        <button type="button" onClick={(event) => {
                                            lastResult.current = event.currentTarget;
                                            setSelected(hit);
                                        }} className="flex w-full items-center gap-3 rounded-sm px-2 py-3 text-left hover:bg-app-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                            <span className="min-w-0 flex-1 space-y-1">
                                                <span className="block break-words font-medium">{hit.title}</span>
                                                <ResultDetails hit={hit} />
                                            </span>
                                            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </div>
            </div>
            {selected && <LegalDocument key={selected.source_id} hit={selected} onBack={returnToResults} />}
        </div>
    );
}

function Coverage({ coverage }: { coverage: ChinaLegalCoverage }) {
    const t = useUiText();
    return (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground tabular-nums">
            {coverage.law_snapshot && <span>{t("Statute snapshot {0}", coverage.law_snapshot)}</span>}
            {coverage.npc_checked_at && <span>{t("NPC catalogue checked {0}", coverage.npc_checked_at.slice(0,10))}</span>}
            {!!coverage.npc_pending && <span>{t("NPC texts awaiting verification: {0}", coverage.npc_pending)}</span>}
            {!!coverage.case_bodies_total && <span>{t("Indexed guiding case texts: {0}/{1}", coverage.case_bodies_indexed, coverage.case_bodies_total)}</span>}
            {coverage.moj_checked_at && <span>{t("Administrative regulations checked {0}", coverage.moj_checked_at.slice(0, 10))}</span>}
            {coverage.case_checked_at && <span>{t("Guiding cases checked {0}", coverage.case_checked_at.slice(0, 10))}</span>}
        </div>
    );
}

function ResultDetails({ hit }: { hit: ChinaLegalSearchHit }) {
    const t = useUiText();
    if (hit.kind === "guiding_case_publication") {
        return (
            <span className="block text-sm text-muted-foreground tabular-nums">
                {[t("Supreme People's Court"), hit.published_at,
                    hit.no_longer_guiding && t("No longer guiding from {0}", hit.no_longer_guiding.effective_at)]
                    .filter(Boolean).join(" · ")}
                {hit.text_excerpt && <span className="mt-1 line-clamp-3 text-foreground">{hit.match_section} · {hit.text_excerpt}</span>}
            </span>
        );
    }
    const metadata = [
        hit.effective_at && t("Effective {0}", hit.effective_at),
        t(hit.as_of_status ?? hit.snapshot_status),
        hit.article,
        hit.article_found === false && t("Article not found in this version"),
    ].filter(Boolean).join(" · ");
    return (
        <>
            <span className="block break-words text-sm text-muted-foreground tabular-nums">{metadata}</span>
            {!!hit.related_decisions?.length && <span className="block font-medium text-foreground">{t("Later NPC decisions mention this law. Check the affected provisions.")}</span>}
            {hit.text_excerpt && <span className="line-clamp-2 break-words text-sm text-foreground">{hit.text_excerpt}</span>}
        </>
    );
}

function LegalDocument({ hit, onBack }: { hit: ChinaLegalSearchHit; onBack: () => void }) {
    const t = useUiText();
    const back = useRef<HTMLButtonElement>(null);
    const [state, setState] = useState<{ document?: SourceDocument; failed?: boolean }>({});
    const [retry, setRetry] = useState(0);
    const placeholder = useMemo<SourceDocument>(() => ({
        document_id: hit.source_id,
        title: hit.title,
        type: hit.kind === "legislation" ? "legislation" : "case",
        metadata: [],
        quotes: [],
    }), [hit]);
    const activeQuote = useMemo(() => hit.text_excerpt
        ? { quote: hit.text_excerpt, target: {} }
        : null, [hit]);

    useEffect(() => {
        let active = true;
        void getPanelDocument(hit.source_id).then((document) => {
            if (active) setState({ document });
        }).catch(() => {
            if (active) setState({ failed: true });
        });
        return () => { active = false; };
    }, [hit.source_id, retry]);

    useEffect(() => { back.current?.focus(); }, []);

    // URLs come from the indexed official records. Allow only an HTTPS navigation.
    const sourceUrl = hit.url.startsWith("https://") ? hit.url : null;
    return (
        <section className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-4 sm:px-7" aria-label={hit.title}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <button ref={back} type="button" onClick={onBack}
                    className="inline-flex items-center gap-2 rounded-sm px-2 py-2 text-sm font-medium hover:bg-app-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                    {t("Back to results")}
                </button>
                {hit.kind === "guiding_case_publication" && hit.no_longer_guiding && (
                    <a href={hit.no_longer_guiding.notice_url} target="_blank" rel="noopener noreferrer"
                        className="rounded-sm px-2 py-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {t("Open notice on guiding status")}
                    </a>
                )}
                {sourceUrl && (
                    <a href={sourceUrl} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-sm px-2 py-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {t("Open official source")}
                        <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
                    </a>
                )}
            </div>
            {hit.kind === "legislation" && !!hit.related_decisions?.length && <aside className="my-2 space-y-1 text-sm"><p>{t("Later NPC decisions mention this law. Check the affected provisions.")}</p>{hit.related_decisions.map(d=><a className="block underline underline-offset-2" key={d.source_id} href={d.url} target="_blank" rel="noopener noreferrer">{d.title}{d.effective_at && ` · ${d.effective_at}`}</a>)}</aside>}
            <CaseView document={state.document ?? placeholder} activeQuote={activeQuote}
                isLoading={!state.document && !state.failed}
                error={state.failed ? t("The text is temporarily unavailable. Try again or open the official source.") : null}
                onRetry={() => { setState({}); setRetry((value) => value + 1); }} />
        </section>
    );
}
