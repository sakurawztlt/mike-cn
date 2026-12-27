import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { CaseAnalysisReport, ProjectEvidenceItem } from "@mike/contracts";
import { ProjectCaseAnalysis } from "./ProjectCaseAnalysis";
import {
    analyzeProjectCase,
    getProjectEvidence,
    getProject,
    MikeApiError,
    uploadProjectDocument,
} from "@/app/lib/mikeApi";
import { downloadBlob } from "@/app/lib/downloadDocument";

vi.mock("@/app/lib/mikeApi", async (original) => ({
    ...(await original<typeof import("@/app/lib/mikeApi")>()),
    analyzeProjectCase: vi.fn(),
    getProjectEvidence: vi.fn(),
    getProject: vi.fn(),
    uploadProjectDocument: vi.fn(),
}));
vi.mock("./ProjectWorkspace", () => ({ useProjectWorkspace: () => ({ setProject: vi.fn() }) }));
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/app/hooks/useConfiguredModels", () => ({
    useConfiguredModels: () => [{ id: "m", label: "Model" }],
}));

const entry: ProjectEvidenceItem = {
    id: "a",
    number: 1,
    version_id: "original",
    document_id: "doc",
    file_type: "pdf",
    filename: "annex.pdf",
    purpose: "Original",
    locator: "p. 4",
    missing: "",
    version_number: 1,
    availability: "available",
    updated_at: "revision",
};
const items: ProjectEvidenceItem[] = [
    entry,
    { ...entry, id: "b", number: 2 },
    { ...entry, id: "c", number: 3, availability: "changed" },
];
const result: CaseAnalysisReport = {
    mode: "analysis",
    created_at: "2026-01-01T00:00:00Z",
    word_base64: btoa("docx-test"),
    sources: [{ ...entry, input: "text" }],
    timeline: [
        {
            fact: "Delivery",
            date: null,
            date_matched: false,
            status: "uncertain",
            citations: [{ number: 1, page: 4, match: "text", quote: "signed" }],
        },
    ],
    issues: [
        {
            question: "Who signed?",
            claim: "Buyer",
            defense: "Employee",
            gaps: ["Mandate"],
            next_step: "Verify",
            citations: [],
            authorities: [],
        },
    ],
    checked: ["amount"],
    draft: { visual: false },
    findings: [
        {
            category: "amount",
            passage: "300",
            problem: "Check amount",
            suggestion: "Review total",
            citations: [],
            authorities: [],
        },
    ],
    references: [{ kind: "evidence", number: 88, status: "absent" }],
};
function show() {
    const user = userEvent.setup();
    render(
        <ProjectCaseAnalysis
            projectId="p"
            documents={[]}
            items={items}
            initialSelection={[entry]}
            onDirectoryLoaded={vi.fn()}
        />,
    );
    return user;
}
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(analyzeProjectCase).mockResolvedValue(result);
});

it("requires an explicit model action and sends only the checked revisions", async () => {
    const user = show();
    expect(screen.getByRole("checkbox", { name: "Select evidence 3" })).toBeDisabled();
    await user.type(screen.getByLabelText("Draft text"), "300");
    expect(analyzeProjectCase).not.toHaveBeenCalled();
    await user.click(button("Analyze case"));
    expect(analyzeProjectCase).toHaveBeenCalledWith(
        "p",
        expect.objectContaining({
            mode: "analysis",
            model: "m",
            items: [{ id: "a", updated_at: "revision" }],
            draft: { kind: "text", text: "300" },
        }),
        expect.any(AbortSignal),
    );
    expect(await screen.findByText("Delivery")).toBeVisible();
    expect(screen.getByRole("link", { name: /Evidence 1/ })).toHaveAttribute(
        "href",
        "/projects/p/evidence?item=a&page=4",
    );
    await user.click(button("Issues in dispute 1"));
    expect(screen.getByText("Who signed?")).toBeVisible();
    expect(screen.getByText("Mandate")).toBeVisible();
    await user.click(button("Draft review 1"));
    expect(screen.getByText(/Review total/)).toBeVisible();
    await user.click(button("Download Word"));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    vi.mocked(uploadProjectDocument).mockResolvedValue({ id: "report-7", filename: "Report.docx" } as Awaited<
        ReturnType<typeof uploadProjectDocument>
    >);
    await user.click(button("Save to project"));
    expect(uploadProjectDocument).toHaveBeenCalledWith("p", expect.any(File));
    expect(screen.getByRole("link", { name: /Report.docx/ })).toHaveAttribute(
        "href", "/projects/p/evidence?view=reports&report=report-7",
    );
    expect(button("Saved to project")).toBeDisabled();
    await user.click(button("Change inputs"));
    expect(screen.getByLabelText("Draft text")).toHaveValue("300");
    await user.click(button("View last report"));
    expect(button("Saved to project")).toBeDisabled();
    expect(analyzeProjectCase).toHaveBeenCalledTimes(1);
});

it("checks citations without sending selected evidence or a model request", async () => {
    const user = show();
    vi.mocked(analyzeProjectCase).mockResolvedValueOnce({ ...result, mode: "references" });
    expect(button("Check draft locally")).toBeDisabled();
    await user.type(screen.getByLabelText("Draft text"), "证据88");
    await user.click(button("Check draft locally"));
    expect(analyzeProjectCase).toHaveBeenCalledWith(
        "p",
        expect.objectContaining({
            mode: "references",
            items: [],
            model: undefined,
        }),
        expect.any(AbortSignal),
    );
    expect(await screen.findByText(/Number absent/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Case timeline/ })).toBeNull();
});

it("keeps edits and unchecks stale material instead of rerunning", async () => {
    const user = show();
    vi.mocked(analyzeProjectCase).mockRejectedValueOnce(
        new MikeApiError({ status: 409, message: "Changed" }),
    );
    vi.mocked(getProject).mockResolvedValue({ id: "p" } as Awaited<ReturnType<typeof getProject>>);
    vi.mocked(getProjectEvidence).mockResolvedValue({
        can_edit: true,
        items: [{ ...entry, updated_at: "new" }],
    });
    await user.type(screen.getByLabelText("Draft text"), "private note");
    await user.click(button("Analyze case"));
    await user.click(await screen.findByRole("button", { name: "Refresh and review" }));
    await waitFor(() => expect(button("Analyze case")).toBeDisabled());
    expect(screen.getByLabelText("Draft text")).toHaveValue("private note");
    expect(analyzeProjectCase).toHaveBeenCalledTimes(1);
});

it("aborts analysis on cancel and ignores a late completion", async () => {
    const user = show();
    let done!: (value: CaseAnalysisReport) => void;
    vi.mocked(analyzeProjectCase).mockReturnValueOnce(
        new Promise((resolve) => {
            done = resolve;
        }),
    );
    await user.click(button("Analyze case"));
    await user.click(button("Cancel"));
    done(result);
    expect(vi.mocked(analyzeProjectCase).mock.calls[0][2].aborted).toBe(true);
    expect(screen.queryByText("Delivery")).toBeNull();
    expect(button("Analyze case")).toBeEnabled();
});
