import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { EvidenceDialog } from "./EvidenceDialog";
import type { ProjectEvidenceItem } from "@mike/contracts";
import {
  changeEvidence,
  fileProjectEvidence,
  getProjectEvidence,
  listDocumentVersions,
  MikeApiError,
} from "@/app/lib/mikeApi";
vi.mock("@/app/lib/mikeApi", async (original) => ({
  ...(await original<typeof import("@/app/lib/mikeApi")>()),
  getProjectEvidence: vi.fn(),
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

const filed: ProjectEvidenceItem = {
  id: "item",
  number: 4,
  filename: "Annex.pdf",
  document_id: "doc",
  version_id: "v1",
  version_number: 1,
  file_type: "pdf",
  purpose: "Original purpose",
  locator: "p. 1",
  missing: "",
  updated_at: "revision1",
  availability: "available",
};

it("reconciles both editors' work, resolves a disputed field explicitly and saves against the new revision", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  vi.mocked(changeEvidence)
    .mockRejectedValueOnce(
      new MikeApiError({ status: 409, message: "Conflict" }),
    )
    .mockResolvedValueOnce({ id: filed.id });
  vi.mocked(getProjectEvidence).mockResolvedValueOnce({
    can_edit: true,
    items: [
      {
        ...filed,
        updated_at: "revision2",
        purpose: "Colleague's purpose",
        missing: "Signature",
      },
    ],
  });
  render(
    <EvidenceDialog
      projectId="case"
      target={{ kind: "edit", entry: filed }}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  const purpose = screen.getByLabelText("Fact to prove");
  await user.clear(purpose);
  await user.type(purpose, "My purpose");
  const save = screen.getByRole("button", { name: "Save" });
  await user.click(save);
  await screen.findByText(/Colleague's purpose/);
  expect(save).toBeDisabled();
  expect(purpose).toHaveValue("My purpose");
  expect(screen.getByLabelText("Material still needed")).toHaveValue(
    "Signature",
  );
  await user.click(screen.getByRole("button", { name: "Keep my draft" }));
  await user.click(save);
  expect(changeEvidence).toHaveBeenLastCalledWith("case", "item", "revision2", {
    purpose: "My purpose",
    locator: "p. 1",
    missing: "Signature",
  });
  expect(saved).toHaveBeenCalled();
});

it("keeps a draft readable when another editor removes the entry", async () => {
  const user = userEvent.setup();
  vi.mocked(changeEvidence).mockRejectedValueOnce(
    new MikeApiError({ status: 409, message: "Conflict" }),
  );
  vi.mocked(getProjectEvidence).mockResolvedValueOnce({
    can_edit: true,
    items: [],
  });
  const closed = vi.fn();
  render(
    <EvidenceDialog
      projectId="case"
      target={{ kind: "edit", entry: filed }}
      onSaved={vi.fn()}
      onClose={closed}
    />,
  );
  await user.type(screen.getByLabelText("Material still needed"), "My draft");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("was removed");
  expect(screen.getByLabelText("Material still needed")).toHaveValue(
    "My draft",
  );
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(closed).toHaveBeenCalled();
});

it("retains notes entered while a chat attachment was being filed by someone else", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  vi.mocked(fileProjectEvidence).mockResolvedValueOnce({
    id: filed.id,
    number: filed.number,
    existing: true,
  });
  vi.mocked(getProjectEvidence).mockResolvedValueOnce({
    can_edit: true,
    items: [filed],
  });
  vi.mocked(changeEvidence).mockResolvedValueOnce({ id: filed.id });
  render(
    <EvidenceDialog
      projectId="case"
      target={{
        kind: "file",
        file: {
          document_id: "doc",
          version_id: "v1",
          version_number: 1,
          filename: filed.filename,
        },
      }}
      onSaved={saved}
      onClose={vi.fn()}
    />,
  );
  await user.type(screen.getByLabelText("Material still needed"), "Signature");
  await user.click(screen.getByRole("button", { name: "File evidence" }));
  await screen.findByText(/already filed/);
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Fact to prove")).toHaveValue(filed.purpose);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(changeEvidence).toHaveBeenLastCalledWith(
    "case",
    filed.id,
    filed.updated_at,
    { purpose: filed.purpose, locator: filed.locator, missing: "Signature" },
  );
});
