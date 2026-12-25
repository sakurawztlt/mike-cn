import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProjectEvidenceItem } from "@mike/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import { downloadBlob } from "@/app/lib/downloadDocument";
import { downloadEvidenceExport, getProjectEvidence, MikeApiError } from "@/app/lib/mikeApi";
import { EvidenceExportDialog } from "./EvidenceExportDialog";

vi.mock("@/app/lib/mikeApi", async (original) => ({
    ...(await original<typeof import("@/app/lib/mikeApi")>()),
    getProjectEvidence: vi.fn(),
    downloadEvidenceExport: vi.fn(),
}));
vi.mock("@/app/lib/downloadDocument", () => ({ downloadBlob: vi.fn() }));

function entry(number: number): ProjectEvidenceItem {
    return {
        id: String(number),
        filename: "annex.pdf",
        file_type: "pdf",
        version_id: "file",
        document_id: "doc",
        version_number: 1,
        number,
        purpose: "Signed",
        locator: "p.1",
        missing: "Private note",
        availability: "available",
        updated_at: "old",
    };
}
const items = [entry(1), entry(4), entry(9)];
const file = new Blob(["word"]);
beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(downloadEvidenceExport).mockResolvedValue(file);
});
function show() {
    const close = vi.fn();
    const loaded = vi.fn();
    render(
        <EvidenceExportDialog
            projectId="p"
            initialItems={items}
            total={10}
            onClose={close}
            onDirectoryLoaded={loaded}
        />,
    );
    return { user: userEvent.setup(), close, loaded };
}

it("previews only the displayed entries, hides private notes, and downloads the chosen edition", async () => {
    const { user, close } = show();
    const all = await screen.findByRole("checkbox", { name: "Select all shown" });
    expect(screen.queryByText("Private note")).toBeNull();
    expect(screen.getByText("3 shown of 10 in the directory")).toBeVisible();
    await user.click(all);
    expect(screen.getByRole("button", { name: "Download Word (0)" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select evidence 4" }));
    expect(all).toBePartiallyChecked();
    await user.click(screen.getByRole("button", { name: "Team copy" }));
    expect(screen.getAllByText("Private note")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Download Word (1)" }));
    expect(downloadEvidenceExport).toHaveBeenCalledWith(
        "p",
        "team",
        [entry(4)],
        false,
        expect.any(AbortSignal),
    );
    expect(downloadBlob).toHaveBeenCalledWith(file, "Evidence directory (team).docx");
    expect(close).toHaveBeenCalled();
});

it("does not bundle missing originals and keeps ZIP an explicit choice", async () => {
    const user = userEvent.setup();
    render(
        <EvidenceExportDialog
            projectId="p"
            initialItems={[entry(1), { ...entry(4), availability: "changed" }]}
            total={2}
            onClose={vi.fn()}
            onDirectoryLoaded={vi.fn()}
        />,
    );
    const include = await screen.findByRole("checkbox", { name: "Include originals (ZIP)" });
    expect(include).not.toBeChecked();
    await user.click(include);
    expect(screen.getByRole("button", { name: "Download ZIP (2)" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Uncheck unavailable originals");
    await user.click(screen.getByRole("checkbox", { name: "Select evidence 4" }));
    await user.click(screen.getByRole("button", { name: "Download ZIP (1)" }));
    expect(downloadEvidenceExport).toHaveBeenCalledWith(
        "p",
        "client",
        [entry(1)],
        true,
        expect.any(AbortSignal),
    );
    expect(downloadBlob).toHaveBeenCalledWith(file, "Evidence package (client).zip");
});

it("requires review after another editor changes the selection, without silently adding new entries", async () => {
    const { user, loaded } = show();
    vi.mocked(downloadEvidenceExport).mockRejectedValueOnce(
        new MikeApiError({ status: 409, message: "changed" }),
    );
    const latest = {
        can_edit: false,
        items: [entry(1), { ...entry(4), updated_at: "new", purpose: "Changed" }, entry(11)],
    };
    vi.mocked(getProjectEvidence).mockResolvedValue(latest);
    await user.click(await screen.findByRole("button", { name: "Download Word (3)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("selected evidence changed");
    expect(downloadBlob).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Refresh and review" }));
    expect(await screen.findByText("Changed")).toBeVisible();
    expect(loaded).toHaveBeenCalledWith(latest);
    expect(screen.getByRole("checkbox", { name: "Select evidence 4" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Select evidence 9" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Select evidence 11" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Download Word (1)" }));
    await waitFor(() =>
        expect(downloadBlob).toHaveBeenCalledWith(file, "Evidence directory (client).docx"),
    );
    expect(downloadEvidenceExport).toHaveBeenLastCalledWith(
        "p",
        "client",
        [entry(1)],
        false,
        expect.any(AbortSignal),
    );
});

it("cancels an in-flight export and ignores a late response", async () => {
    const { user, close } = show();
    let resolve!: (value: Blob) => void;
    const pending = new Promise<Blob>((done) => {
        resolve = done;
    });
    vi.mocked(downloadEvidenceExport).mockReturnValueOnce(pending);
    await user.click(await screen.findByRole("button", { name: "Download Word (3)" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(vi.mocked(downloadEvidenceExport).mock.calls[0][4]?.aborted).toBe(true);
    resolve(file);
    await screen.findByRole("button", { name: "Download Word (3)" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(downloadBlob).not.toHaveBeenCalled();
});
