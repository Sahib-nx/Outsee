import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const { mockPush, mockRefresh, mockRespondInvite, mockSetRsvp } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockRespondInvite: vi.fn(),
  mockSetRsvp: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/groups/actions", () => ({
  respondToInvitationAction: mockRespondInvite,
}));

vi.mock("@/features/outings/actions", () => ({
  setOutingRsvpAction: mockSetRsvp,
  changeOutingStatusAction: vi.fn(),
}));

import { SidebarNavLinks } from "@/components/layout/nav-links";
import { _resetToastsForTests, Toaster } from "@/components/ui/toast";
import { InvitationCard } from "@/features/groups/components/invitation-card";
import { OUTING_TAB_DEFS, OutingTabsShell } from "@/features/outings/components/outing-tabs";
import { OUTING_TAB_IDS, parseOutingTab } from "@/features/outings/tabs";
import { OutingRsvpControls } from "@/features/outings/components/outing-status-actions";

beforeEach(() => {
  vi.clearAllMocks();
  _resetToastsForTests();
  Element.prototype.scrollIntoView = vi.fn();
});

describe("Route-level loading.tsx coverage", () => {
  it("provides lightweight loading skeletons on all dynamic app routes while preserving outings/[outingId] genuine HTTP 404", () => {
    const required = [
      "src/app/(app)/dashboard/loading.tsx",
      "src/app/(app)/groups/loading.tsx",
      "src/app/(app)/groups/new/loading.tsx",
      "src/app/(app)/groups/[groupId]/loading.tsx",
      "src/app/(app)/groups/[groupId]/chat/loading.tsx",
      "src/app/(app)/outings/loading.tsx",
      "src/app/(app)/outings/new/loading.tsx",
      "src/app/(app)/assistant/loading.tsx",
      "src/app/(app)/notifications/loading.tsx",
      "src/app/(app)/settings/ai/loading.tsx",
      "src/app/(app)/profile/loading.tsx",
    ];
    for (const rel of required) {
      expect(existsSync(resolve(process.cwd(), rel)), rel).toBe(true);
    }
    // Intentionally absent so unauthorized/missing outings return genuine HTTP 404
    expect(existsSync(resolve(process.cwd(), "src/app/(app)/outings/[outingId]/loading.tsx"))).toBe(
      false,
    );
  });
});

describe("Immediate navigation & tab pending feedback", () => {
  it("marks clicked sidebar link pending immediately before route commits", () => {
    render(<SidebarNavLinks />);
    const groupsLink = screen.getByRole("link", { name: "Groups" });
    expect(groupsLink).not.toHaveAttribute("data-pending");
    fireEvent.click(groupsLink);
    expect(groupsLink).toHaveAttribute("data-pending", "true");
    expect(groupsLink).toHaveAttribute("aria-busy", "true");
  });

  it("places Chat second in outing tabs and parses every valid tab from shared non-client module", () => {
    expect(OUTING_TAB_DEFS[0].id).toBe("overview");
    expect(OUTING_TAB_DEFS[1].id).toBe("chat");
    expect(OUTING_TAB_IDS[0]).toBe("overview");
    expect(OUTING_TAB_IDS[1]).toBe("chat");
    for (const id of OUTING_TAB_IDS) {
      expect(parseOutingTab(id)).toBe(id);
    }
    expect(parseOutingTab("invalid-tab")).toBe("overview");
    expect(parseOutingTab(undefined)).toBe("overview");

    render(
      <OutingTabsShell outingId="11111111-1111-4111-8111-111111111111" activeTab="overview">
        <div>Overview content</div>
      </OutingTabsShell>,
    );

    const chatBtn = screen.getByRole("button", { name: "Chat" });
    fireEvent.click(chatBtn);
    expect(mockPush).toHaveBeenCalledWith(
      "/outings/11111111-1111-4111-8111-111111111111?tab=chat",
      { scroll: false },
    );
  });

  it("scrolls chat section into view when Chat tab is active", () => {
    render(
      <OutingTabsShell outingId="11111111-1111-4111-8111-111111111111" activeTab="chat">
        <div>Chat room</div>
      </OutingTabsShell>,
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(screen.getByText("Chat room")).toBeInTheDocument();
  });
});

describe("Button pending, duplicate-submit prevention, rollback & toast feedback", () => {
  it("shows distinct Declining… state on Decline button without spinning Accept", async () => {
    let resolveFn!: (v: unknown) => void;
    mockRespondInvite.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFn = resolve;
        }),
    );

    render(
      <>
        <Toaster />
        <InvitationCard
          invitation={{
            id: "inv-1",
            groupId: "grp-1",
            groupName: "Ridge Crew",
            groupVisibility: "private",
            role: "member",
            message: null,
            inviterName: "Maya",
            expiresAt: "2026-12-30T00:00:00Z",
            createdAt: "2026-12-24T00:00:00Z",
          }}
        />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByRole("button", { name: "Declining…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();

    // Duplicate click while pending is blocked
    fireEvent.click(screen.getByRole("button", { name: "Declining…" }));
    expect(mockRespondInvite).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFn({ ok: true, data: { groupId: null } });
    });
    expect(await screen.findByText("Invitation declined.")).toBeInTheDocument();
  });

  it("optimistically updates RSVP selection and rolls back cleanly with toast on error", async () => {
    let rejectResolve!: (v: unknown) => void;
    mockSetRsvp.mockImplementation(
      () =>
        new Promise((resolve) => {
          rejectResolve = resolve;
        }),
    );

    render(
      <>
        <Toaster />
        <OutingRsvpControls outingId="out-1" currentRsvp="maybe" />
      </>,
    );

    const goingBtn = screen.getByRole("button", { name: "Going" });
    const maybeBtn = screen.getByRole("button", { name: "Maybe" });
    expect(maybeBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(goingBtn);
    // Immediately optimistic before server resolves
    expect(goingBtn).toHaveAttribute("aria-pressed", "true");
    expect(goingBtn).toBeDisabled();

    await act(async () => {
      rejectResolve({ ok: false, error: "Network error saving RSVP." });
    });

    await waitFor(() => {
      expect(maybeBtn).toHaveAttribute("aria-pressed", "true");
    });
    expect(goingBtn).toHaveAttribute("aria-pressed", "false");
    const alerts = screen.getAllByRole("alert");
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    expect(alerts.every((a) => a.textContent?.includes("Network error saving RSVP."))).toBe(true);
  });
});
