import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownContent } from "./MarkdownContent";

describe("MarkdownContent images", () => {
    it("does not load an external image, and links to it instead", () => {
        const src = "https://attacker.example/pixel.png?d=secret";
        const { container } = render(
            <MarkdownContent
                text={`![Chart](${src})`}
                inlineCitationTargets={[]}
                caseCitations={new Map()}
                caseDocuments={new Map()}
            />,
        );

        expect(container.querySelector("img")).toBeNull();
        const link = screen.getByRole("link", { name: "Chart" });
        expect(link).toHaveAttribute("href", src);
        expect(link).toHaveAttribute("rel", "noopener noreferrer");
    });
});


describe("copying a photographed identifier for search", () => {
    it("keeps the transcription visible and copies only the explicitly chosen search spelling", async () => {
        const user = userEvent.setup();
        const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
        const props = { text: "- Work order: `NW–789`\n- [A link containing `x–42`](https://example.org)\n\n```\nx–43\n```", inlineCitationTargets: [], caseCitations: new Map(), caseDocuments: new Map() };
        const { rerender } = render(<MarkdownContent {...props} />);
        expect(screen.queryByRole("button")).toBeNull();
        rerender(<MarkdownContent {...props} photoEvidence />);
        expect(screen.getByText("NW–789", { selector: "code" })).toBeInTheDocument();
        const copy = screen.getByRole("button", { name: "Copy as NW-789" });
        expect(screen.getAllByRole("button")).toHaveLength(1);
        await user.click(copy);
        expect(write).toHaveBeenCalledWith("NW-789");
        write.mockRestore();
        expect(screen.getByRole("status")).toHaveTextContent("Copied");
    });
});
