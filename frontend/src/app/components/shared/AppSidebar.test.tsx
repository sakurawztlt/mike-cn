import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listProjectsPage } from "@/app/lib/mikeApi";
import { ToastViewportUI, clearToasts } from "@mike/ui";
import { AppSidebar } from "./AppSidebar";

const { signOut, push } = vi.hoisted(() => ({ signOut: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push }),
    usePathname: () => "/assistant",
}));

vi.mock("next/image", () => ({
    default: () => <span aria-hidden="true" />,
}));

vi.mock("@/app/lib/mikeApi", () => ({
    listProjectsPage: vi.fn(),
}));

vi.mock("@/app/contexts/AuthContext", () => ({
    useAuth: () => ({
        user: { id: "sidebar-user", email: "alice@example.com" },
        signOut,
    }),
}));

vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({
        profile: { displayName: "Alice", tier: "Free" },
    }),
}));

vi.mock("@/app/contexts/ChatHistoryContext", () => ({
    useChatHistoryContext: () => ({
        chats: [],
        loadingMoreChats: false,
        loadMoreChats: vi.fn(),
        setCurrentChatId: vi.fn(),
    }),
}));

vi.mock("@/app/components/chat/mike-icon", () => ({
    MikeIcon: () => <span aria-hidden="true" />,
}));

function renderSidebar() {
    return render(
        <>
            <AppSidebar isOpen onToggle={vi.fn()} />
            <ToastViewportUI />
        </>,
    );
}

describe("AppSidebar failures", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearToasts();
        vi.mocked(listProjectsPage).mockResolvedValue([]);
        signOut.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        clearToasts();
    });

    it.each([390, 1200])("opens the legal library and closes the sidebar only on mobile (%s px)", async (width) => {
        vi.stubGlobal("innerWidth", width);
        const onToggle = vi.fn();
        const user = userEvent.setup();
        render(<AppSidebar isOpen onToggle={onToggle} />);
        await user.click(screen.getByRole("button", { name: "China Legal Library" }));
        expect(push).toHaveBeenCalledWith("/legal-research");
        expect(onToggle).toHaveBeenCalledTimes(width < 768 ? 1 : 0);
    });

    // The old catch emptied the section, so a failed request looked exactly
    // like an account with no projects.
    it("tells the user when recent projects cannot be loaded", async () => {
        vi.mocked(listProjectsPage).mockRejectedValue(new Error("boom"));

        renderSidebar();

        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                "Couldn't load your recent projects",
            ),
        );
    });

    it("retries the recent projects load from the toast", async () => {
        const user = userEvent.setup();
        vi.mocked(listProjectsPage).mockRejectedValueOnce(
            new Error("boom"),
        );

        renderSidebar();

        await waitFor(() => screen.getByRole("alert"));
        await user.click(screen.getByRole("button", { name: "Retry" }));

        await waitFor(() =>
            expect(listProjectsPage).toHaveBeenCalledTimes(2),
        );
    });

    // A failed sign-out leaves the session live; signing out again is safe,
    // so the notice offers Retry rather than only "try again".
    it("reports a failed sign-out with a Retry", async () => {
        const user = userEvent.setup();
        signOut.mockRejectedValue(new TypeError("Failed to fetch"));

        renderSidebar();

        await user.click(screen.getByText("Alice").closest("button")!);
        await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

        await waitFor(() =>
            expect(screen.getByRole("alert")).toHaveTextContent(
                "Couldn't sign out",
            ),
        );
        expect(
            screen.getByRole("button", { name: "Retry" }),
        ).toBeInTheDocument();
    });
});
