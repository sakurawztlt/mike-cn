import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { ProjectEvidenceItem, SavedCaseReview } from "@mike/contracts";
import { reviewSavedCase } from "@/app/lib/mikeApi";
import type { Document } from "../shared/types";
import { SavedCaseReports, reusableSources } from "./SavedCaseReports";

vi.mock("@/app/lib/mikeApi", async (original) => ({
    ...(await original<typeof import("@/app/lib/mikeApi")>()),
    reviewSavedCase: vi.fn(),
}));
vi.mock("../shared/DocumentContent", () => ({
    DocumentContent: ({ document }: { document: { version_id: string } }) => (
        <p>{document.version_id}</p>
    ),
}));

const entry: ProjectEvidenceItem = {
    id: "id-4",
    number: 4,
    filename: "original.pdf",
    file_type: "pdf",
    document_id: "doc",
    version_id: "v1",
    current_version_id: "v2",
    version_number: 1,
    purpose: "",
    locator: "p. 3",
    missing: "Signature",
    updated_at: "revision",
    availability: "available",
};
const report = (id: string) =>
    ({
        id,
        filename: "文书本地核对（团队内部）-20261226003449.docx",
        current_version_id: id + "-saved",
        file_type: "docx",
        status: "ready",
        created_at: "2026-12-26T00:34:10Z",
    }) as Document;

const review: SavedCaseReview = {
    mode: "references",
    as_of: "2024-07-01",
    saved_at: "2026-12-26T00:34:10Z",
    provisions: [],
    provisions_truncated: false,
    citations: [
        { number: 4, pages: [2, 3], item: entry, updated: true },
        { number: 5, pages: [], item: null, updated: false },
        {
            number: 6,
            pages: [],
            item: { ...entry, id: "invalid", number: 6, availability: "changed" },
            updated: false,
        },
    ],
    unresolved: [{ number: 88, item: { ...entry, id: "found", number: 88 } }],
    other_updates: [{ ...entry, number: 20, id: "later" }],
};

const common = {
    projectId: "p",
    items: [entry],
    documents: [report("first"), report("second")],
    refresh: vi.fn(),
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(reviewSavedCase).mockResolvedValue(review);
});

it("reuses only valid original identities, preserving every linked PDF page and excluding new material", async () => {
    const onReuse = vi.fn();
    const user = userEvent.setup();
    render(<SavedCaseReports {...common} reportId={null} onReuse={onReuse} />);
    expect(screen.getByRole("combobox")).toHaveAttribute("title", common.documents[0].filename);
    expect(screen.getAllByRole("option", { name: /Local checks/ })).toHaveLength(2);
    expect((await screen.findByRole("link", { name: /Page 2/ })).getAttribute("href")).toContain(
        "item=id-4&page=2",
    );
    expect(screen.getByRole("link", { name: /Page 3/ })).toHaveAttribute(
        "href",
        "/projects/p/evidence?item=id-4&page=3",
    );
    expect(screen.getByText(/No longer in/)).toBeVisible();
    expect(screen.getByText(/Now filed/)).toBeVisible();
    expect(reusableSources(review)).toEqual([entry]);
    await user.click(screen.getByRole("button", { name: "Reuse available evidence (1)" }));
    expect(onReuse).toHaveBeenCalledWith(common.documents[0]);
    await user.click(screen.getByRole("button", { name: "Report original" }));
    expect(screen.getByText("first-saved")).toBeVisible();
});

it("ignores a late report load after a different file was selected and hides write actions for viewers", async () => {
    let release!: (value: SavedCaseReview) => void;
    vi.mocked(reviewSavedCase).mockReturnValueOnce(
        new Promise((resolve) => {
            release = resolve;
        }),
    );
    const { rerender } = render(<SavedCaseReports {...common} reportId="first" />);
    const firstSignal = vi.mocked(reviewSavedCase).mock.calls[0][2];
    rerender(<SavedCaseReports {...common} reportId="second" />);
    await screen.findByText(/No longer in/);
    expect(firstSignal.aborted).toBe(true);
    release({ ...review, citations: [] });
    await waitFor(() => expect(screen.getByText(/No longer in/)).toBeVisible());
    expect(screen.queryByRole("button", { name: /Reuse/ })).toBeNull();
});

it("does not silently substitute the most recent report for an invalid bookmark", () => {
    render(<SavedCaseReports {...common} reportId="removed" />);
    expect(screen.getByText(/report is unavailable/)).toBeVisible();
    expect(reviewSavedCase).not.toHaveBeenCalled();
});

it("presents both provision texts, dates and library links, with a warning if a number is missing", async () => {
    const user = userEvent.setup();
    const provision = { law: "公司法", article: "第四十七条" };
    const source = {
        title: "公司法",
        status: "current",
        amendments: [],
        effective_at: "2018-10-26",
        text: "Earlier text",
        url: "https://example.org/old",
    };
    vi.mocked(reviewSavedCase).mockResolvedValue({
        ...review,
        as_of: "2024-06-30",
        provisions: [
            {
                at_date: { ...provision, source },
                current: {
                    ...provision,
                    source: {
                        ...source,
                        text: "Later text",
                        effective_at: "2024-07-01",
                        url: "https://example.org/current",
                    },
                },
            },
            {
                at_date: { ...provision, article: "第四十八条", source },
                current: { ...provision, article: "第四十八条" },
            },
        ],
    });
    render(<SavedCaseReports {...common} reportId={null} />);
    await user.click(await screen.findByRole("button", { name: "Check statutes (2)" }));
    const first = within(
        screen.getByText(/Text differs at this article number/).closest("details")!,
    );
    expect(first.getByText("Earlier text")).toBeVisible();
    expect(first.getByText("Later text")).toBeVisible();
    expect(first.getByText(/Effective 2018/)).toBeVisible();
    expect(first.getByText(/Effective 2024/)).toBeVisible();
    expect(
        first
            .getAllByRole("link", { name: /Official source/ })
            .map((el) => el.getAttribute("href")),
    ).toEqual(["https://example.org/old", "https://example.org/current"]);
    await user.click(screen.getByText(/第四十八条/));
    expect(screen.getByText(/No matching provision found/)).toBeVisible();
});
