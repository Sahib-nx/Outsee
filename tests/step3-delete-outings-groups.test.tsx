import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockGetOutingPreview,
  mockGetGroupPreview,
  mockDeleteOuting,
  mockDeleteGroup,
  mockChangeStatus,
  mockPush,
  mockRefresh,
} = vi.hoisted(() => ({
  mockGetOutingPreview: vi.fn(),
  mockGetGroupPreview: vi.fn(),
  mockDeleteOuting: vi.fn(),
  mockDeleteGroup: vi.fn(),
  mockChangeStatus: vi.fn(),
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh, replace: vi.fn() }),
}));

vi.mock("@/features/deletion/actions", () => ({
  getOutingDeletePreviewAction: mockGetOutingPreview,
  getGroupDeletePreviewAction: mockGetGroupPreview,
  deleteOutingAction: mockDeleteOuting,
  deleteGroupAction: mockDeleteGroup,
}));

vi.mock("@/features/outings/actions", () => ({
  changeOutingStatusAction: mockChangeStatus,
}));

import { DeletedRecordState } from "@/components/layout/deleted-record-state";
import { DeleteEntityMenu } from "@/features/deletion/components/delete-entity-menu";

const OUTING_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DeleteEntityMenu owner-only visibility, lazy preview & confirmations", () => {
  it("hides completely from non-owners and never loads preview before opening", () => {
    const { container } = render(
      <DeleteEntityMenu
        entityType="outing"
        entityId={OUTING_ID}
        entityName="Triund Trek"
        isOwner={false}
      />,
    );
    expect(container.firstChild).toBeNull();
    expect(mockGetOutingPreview).not.toHaveBeenCalled();
  });

  it("lazy-loads outing preview, warns on unpaid balance, and offers Cancel outing instead", async () => {
    mockGetOutingPreview.mockResolvedValueOnce({
      ok: true,
      data: {
        title: "Triund Trek",
        status: "planned",
        canCancelInstead: true,
        expenseCount: 3,
        settlementCount: 1,
        hasSplit: true,
        hasAiSummary: true,
        unpaidMinor: 50000,
        currencyCode: "INR",
        checklistCount: 2,
        equipmentCount: 4,
        foodCount: 2,
        taskCount: 3,
        stopCount: 1,
        messageCount: 12,
        fileCount: 2,
      },
    });
    mockChangeStatus.mockResolvedValueOnce({ ok: true, data: undefined, message: "Cancelled" });

    render(
      <DeleteEntityMenu
        entityType="outing"
        entityId={OUTING_ID}
        entityName="Triund Trek"
        isOwner
      />,
    );

    // Must NOT prefetch deletion details on mount
    expect(mockGetOutingPreview).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /More options for Triund Trek/i }));
    expect(mockGetOutingPreview).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("menuitem", { name: /Delete outing/i }));
    await waitFor(() => expect(mockGetOutingPreview).toHaveBeenCalledWith(OUTING_ID));

    expect(await screen.findByText(/Unpaid balances detected/i)).toBeInTheDocument();
    expect(screen.getByText(/Expenses: 3/)).toBeInTheDocument();
    expect(screen.getByText(/Uploaded files: 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Cancel outing instead/i }));
    await waitFor(() => expect(mockChangeStatus).toHaveBeenCalledWith(OUTING_ID, "cancelled"));
  });

  it("requires typing exact group name before deleting a group", async () => {
    mockGetGroupPreview.mockResolvedValueOnce({
      ok: true,
      data: {
        name: "Ridge Crew",
        outingCount: 2,
        memberCount: 4,
        expenseCount: 5,
        unpaidMinor: 0,
        currencyCode: "INR",
        messageCount: 20,
        fileCount: 3,
        splitCount: 2,
        summaryCount: 1,
      },
    });
    mockDeleteGroup.mockResolvedValueOnce({
      ok: true,
      data: { redirectHref: "/groups" },
      message: "Group deleted.",
    });

    render(
      <DeleteEntityMenu entityType="group" entityId={GROUP_ID} entityName="Ridge Crew" isOwner />,
    );

    fireEvent.click(screen.getByRole("button", { name: /More options for Ridge Crew/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete group/i }));

    await waitFor(() => expect(mockGetGroupPreview).toHaveBeenCalledWith(GROUP_ID));
    const confirmBtn = screen.getByRole("button", { name: /^Delete group$/i });
    expect(confirmBtn).toBeDisabled();

    const input = screen.getByLabelText(/Type Ridge Crew to confirm/i);
    fireEvent.change(input, { target: { value: "Wrong Name" } });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "Ridge Crew" } });
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(mockDeleteGroup).toHaveBeenCalledWith(GROUP_ID, "Ridge Crew"));
    expect(mockPush).toHaveBeenCalledWith("/groups");
  });
});

describe("DeletedRecordState & migration 000012 SQL security guardrails", () => {
  it("renders 'This was deleted' message with navigation link back", () => {
    render(
      <DeletedRecordState
        entityType="outing"
        title="Triund Trek"
        backHref="/groups/g-1"
        backLabel="Back to group"
      />,
    );
    expect(screen.getByText("This outing was deleted")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to group/i })).toHaveAttribute(
      "href",
      "/groups/g-1",
    );
  });

  it("replaces outings_delete_admin with outings_delete_owner and scopes deleted_records to former members", () => {
    const sql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20261224000012_delete_outings_and_groups.sql",
      ),
      "utf8",
    );
    expect(sql).toContain('drop policy if exists "outings_delete_admin" on public.outings');
    expect(sql).toContain("public.is_outing_owner(id)");
    expect(sql).toContain("public.get_group_role(id) = 'owner'");
    expect(sql).toContain("using ((select auth.uid()) = any(member_ids))");
    expect(sql).toContain(
      "revoke insert, update, delete, truncate on public.deleted_records from authenticated",
    );
  });
});
