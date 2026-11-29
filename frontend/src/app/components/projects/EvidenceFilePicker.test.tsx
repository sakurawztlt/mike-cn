import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { EvidenceFilePicker } from "./EvidenceFilePicker";
import { listDocumentVersions } from "@/app/lib/mikeApi";
import type { Document } from "../shared/types";
import type { ProjectEvidenceItem } from "@mike/contracts";
vi.mock("@/app/lib/mikeApi", () => ({ listDocumentVersions: vi.fn() }));

it("opens the saved annotations for a historical edition and files a new edition by its specific version ID", async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const doc = { id: "doc", filename: "Contract.pdf" } as Document;
  const filed = {
    id: "item",
    version_id: "old",
    number: 7,
  } as ProjectEvidenceItem;
  vi.mocked(listDocumentVersions).mockResolvedValue({
    current_version_id: "new",
    versions: [
      { id: "old", version_number: 1, filename: "Draft.pdf" },
      { id: "new", version_number: 2, filename: doc.filename },
      { id: "deleted", version_number: 3, deleted_at: "date" },
    ],
  } as Awaited<ReturnType<typeof listDocumentVersions>>);
  render(
    <EvidenceFilePicker documents={[doc]} items={[filed]} onOpen={onOpen} />,
  );
  await user.selectOptions(screen.getByLabelText("Project file"), "doc");
  const versions = await screen.findByLabelText("File version");
  expect(versions).toHaveValue("new");
  expect(screen.queryByRole("option", { name: "V3" })).toBeNull();
  await user.selectOptions(versions, "old");
  await user.click(
    screen.getByRole("button", { name: "Edit notes for evidence 7" }),
  );
  expect(onOpen).toHaveBeenLastCalledWith({ kind: "edit", entry: filed });
  await user.selectOptions(versions, "new");
  await user.click(
    screen.getByRole("button", { name: "File in this project" }),
  );
  expect(onOpen).toHaveBeenLastCalledWith({
    kind: "file",
    file: {
      document_id: "doc",
      filename: doc.filename,
      version_id: "new",
      version_number: 2,
    },
  });
});
