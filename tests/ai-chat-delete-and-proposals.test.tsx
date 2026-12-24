import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockDeleteAction,
  mockResolveProposal,
  mockRefresh,
  mockPush,
  mockGetCurrentUser,
  mockCreateClient,
} = vi.hoisted(() => ({
  mockDeleteAction: vi.fn(),
  mockResolveProposal: vi.fn(),
  mockRefresh: vi.fn(),
  mockPush: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  mockCreateClient: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh, push: mockPush, replace: vi.fn() }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: mockGetCurrentUser,
  createClient: mockCreateClient,
}));

vi.mock("@/features/ai/actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/ai/actions")>();
  return {
    ...actual,
    deleteAiConversationAction: mockDeleteAction,
    resolveAiActionProposal: mockResolveProposal,
  };
});

import { PersonalAssistant } from "@/features/ai/components/personal-assistant";
import type { UserAiSettingsView } from "@/features/ai/queries";

const CONV_A = "11111111-1111-4111-8111-111111111111";
const CONV_B = "22222222-2222-4222-8222-222222222222";
const OUTING_ID = "33333333-3333-4333-8333-333333333333";
const PROP_ID = "44444444-4444-4444-8444-444444444444";
const USER_ID = "55555555-5555-4555-8555-555555555555";

const baseSettings: UserAiSettingsView = {
  encryptionConfigured: true,
  preferences: {
    defaultProvider: "gemini",
    geminiModel: "gemini-3.5-flash-lite",
    nemotronModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
    personality: "balanced",
  },
  credentials: {
    gemini: {
      provider: "gemini",
      hasKey: true,
      maskedKey: "••••1234",
      status: "connected",
      lastTestedAt: null,
      lastErrorCode: null,
    },
    nemotron: {
      provider: "nemotron",
      hasKey: false,
      maskedKey: null,
      status: "missing",
      lastTestedAt: null,
      lastErrorCode: null,
    },
  },
  usageSummary: { requestsLast30d: 1, inputTokens: 10, outputTokens: 20 },
};

const baseConvs = [
  {
    id: CONV_A,
    title: "Triund Plan",
    outing_id: OUTING_ID,
    provider: "gemini" as const,
    model: "gemini-3.5-flash-lite",
  },
  {
    id: CONV_B,
    title: "Beach Packing",
    outing_id: OUTING_ID,
    provider: "gemini" as const,
    model: "gemini-3.5-flash-lite",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", `/assistant?c=${CONV_A}`);
});

describe("PersonalAssistant chat history delete", () => {
  it("optimistically removes active chat immediately, clears view to empty chat, and updates URL", async () => {
    let resolveDelete!: (v: unknown) => void;
    mockDeleteAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    );

    render(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[{ id: "m-1", role: "user", content: "Old chat message" }]}
        initialProposals={[
          {
            id: PROP_ID,
            outingId: OUTING_ID,
            action_type: "task",
            title: "Book cab",
            status: "proposed",
          },
        ]}
      />,
    );

    const delBtn = screen.getByRole("button", { name: "Delete Triund Plan" });
    // Enforce >=44px mobile touch target
    expect(delBtn.className).toContain("min-h-[44px]");
    expect(delBtn.className).toContain("min-w-[44px]");

    fireEvent.click(delBtn);

    // Immediately gone BEFORE server promise resolves
    expect(screen.queryByText("Triund Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Old chat message")).not.toBeInTheDocument();
    expect(screen.queryByText(/Book cab/)).not.toBeInTheDocument();
    expect(screen.getByText(/Ask me anything about your upcoming outing/i)).toBeInTheDocument();
    expect(window.location.search).toBe("");

    await act(async () => {
      resolveDelete({ ok: true, data: undefined, message: "Chat deleted." });
    });
    expect(mockDeleteAction).toHaveBeenCalledWith(CONV_A);
  });

  it("restores chat list and active chat with error alert when delete fails", async () => {
    mockDeleteAction.mockResolvedValueOnce({ ok: false, error: "Network error deleting chat." });

    render(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[{ id: "m-1", role: "user", content: "Keep me safe" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete Triund Plan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Network error deleting chat.");
    expect(screen.getByText("Triund Plan")).toBeInTheDocument();
    expect(screen.getByText("Keep me safe")).toBeInTheDocument();
    expect(window.location.search).toBe(`?c=${CONV_A}`);
  });
});

describe("PersonalAssistant AI suggestions (Add / Cancel / Retry / Persistence)", () => {
  it("shows loading only on Add, disables both buttons, then displays Added + link without yanking away", async () => {
    let resolveAdd!: (v: unknown) => void;
    mockResolveProposal.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAdd = resolve;
        }),
    );

    render(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[{ id: "m-1", role: "assistant", content: "Suggested task" }]}
        initialProposals={[
          {
            id: PROP_ID,
            outingId: OUTING_ID,
            action_type: "task",
            title: "Book cab",
            status: "proposed",
          },
        ]}
      />,
    );

    const addBtn = screen.getByRole("button", { name: "Confirm & add" });
    const dismissBtn = screen.getByRole("button", { name: "Dismiss" });
    expect(addBtn.className).toContain("min-h-[44px]");
    expect(dismissBtn.className).toContain("min-h-[44px]");

    fireEvent.click(addBtn);

    // Loading ONLY on Add; both disabled to prevent double taps
    expect(screen.getByRole("button", { name: /Adding…/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Dismissing…/i })).not.toBeInTheDocument();

    await act(async () => {
      resolveAdd({ ok: true, data: { redirectTab: "tasks", outingId: OUTING_ID } });
    });

    expect(screen.getByText("Added")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View in tasks" })).toHaveAttribute(
      "href",
      `/outings/${OUTING_ID}?tab=tasks`,
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows error and Retry on failed Add, and Retry succeeds cleanly", async () => {
    mockResolveProposal
      .mockResolvedValueOnce({ ok: false, error: "Database temporarily busy." })
      .mockResolvedValueOnce({ ok: true, data: { redirectTab: "tasks", outingId: OUTING_ID } });

    render(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[]}
        initialProposals={[
          {
            id: PROP_ID,
            outingId: OUTING_ID,
            action_type: "task",
            title: "Pack stove",
            status: "proposed",
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Confirm & add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Database temporarily busy.");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Added")).toBeInTheDocument();
    expect(mockResolveProposal).toHaveBeenCalledTimes(2);
  });

  it("dismisses immediately, restores with error + Retry on failure, and hides rejected proposals on reload", async () => {
    mockResolveProposal.mockResolvedValueOnce({ ok: false, error: "Dismiss failed." });

    const { rerender } = render(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[]}
        initialProposals={[
          {
            id: PROP_ID,
            outingId: OUTING_ID,
            action_type: "task",
            title: "Extra tent",
            status: "proposed",
          },
          {
            id: "prop-rejected",
            outingId: OUTING_ID,
            action_type: "task",
            title: "Already dismissed",
            status: "rejected",
          },
        ]}
      />,
    );

    // Rejected proposal never renders on reload
    expect(screen.queryByText(/Already dismissed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    // Optimistically gone immediately
    expect(screen.queryByText(/Extra tent/)).not.toBeInTheDocument();

    // Server fails -> restored with alert + Retry
    expect(await screen.findByRole("alert")).toHaveTextContent("Dismiss failed.");
    expect(screen.getByText(/Extra tent/)).toBeInTheDocument();

    // Retry succeeds -> disappears permanently
    mockResolveProposal.mockResolvedValueOnce({ ok: true, data: {} });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByText(/Extra tent/)).not.toBeInTheDocument();
    });

    rerender(
      <PersonalAssistant
        settings={baseSettings}
        conversations={baseConvs}
        outings={[{ id: OUTING_ID, title: "Triund Trek" }]}
        initialConversationId={CONV_A}
        initialMessages={[]}
        initialProposals={[]}
      />,
    );
    expect(screen.queryByText(/Extra tent/)).not.toBeInTheDocument();
  });
});

describe("AI server action real error checks & idempotency", () => {
  it("deleteAiConversationAction returns error when DB returns error or missing row", async () => {
    const actualActions =
      await vi.importActual<typeof import("@/features/ai/actions")>("@/features/ai/actions");
    mockGetCurrentUser.mockResolvedValue({ id: USER_ID });
    mockCreateClient.mockResolvedValue({
      from: () => ({
        delete: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
    });

    const missing = await actualActions.deleteAiConversationAction(CONV_A);
    expect(missing.ok).toBe(false);
  });

  it("resolveAiActionProposal skips duplicate insert if proposal is already confirmed", async () => {
    const actualActions =
      await vi.importActual<typeof import("@/features/ai/actions")>("@/features/ai/actions");
    const insertSpy = vi.fn();
    mockGetCurrentUser.mockResolvedValue({ id: USER_ID });
    mockCreateClient.mockResolvedValue({
      from: (table: string) => {
        if (table === "ai_action_proposals") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: PROP_ID,
                      user_id: USER_ID,
                      outing_id: OUTING_ID,
                      action_type: "task",
                      payload: { title: "Book cab" },
                      status: "confirmed",
                      result_target_id: "task-1",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return { insert: insertSpy };
      },
    });

    const res = await actualActions.resolveAiActionProposal(PROP_ID, "confirm");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.alreadyHandled).toBe(true);
    expect(insertSpy).not.toHaveBeenCalled();
  });
});
