import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { EvidenceDialog } from "./EvidenceDialog";
import { fileProjectEvidence, listDocumentVersions } from "@/app/lib/mikeApi";
vi.mock("@/app/lib/mikeApi", () => ({
  fileProjectEvidence: vi.fn(),
  listDocumentVersions: vi.fn(),
  changeEvidence: vi.fn(),
}));
it("only files on explicit confirmation and pins the recorded historical edition of a legacy attachment", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  vi.mocked(listDocumentVersions).mockResolvedValue({
    current_version_id: "new",
    versions: [
      { id: "old", version_number: 1 },
      { id: "new", version_number: 2 },
    ],
  } as Awaited<ReturnType<typeof listDocumentVersions>>);
  vi.mocked(fileProjectEvidence).mockResolvedValue({
    id: "entry",
    number: 3,
    existing: false,
  });
  render(
    <EvidenceDialog
      projectId="project"
      target={{
        kind: "file",
        file: {
          filename: "contract.pdf",
          document_id: "doc",
          version_number: 1,
        },
      }}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  await screen.findByText(/contract.pdf V1/);
  await user.type(screen.getByLabelText("Page or location"), "p. 1");
  expect(fileProjectEvidence).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "File evidence" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(fileProjectEvidence).toHaveBeenCalledWith(
    "project",
    { document_id: "doc", version_id: "old" },
    { purpose: "", locator: "p. 1", missing: "" },
  );
});
