import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockSignOutAction,
  mockSendWebPush,
  mockGetAdminClient,
  mockGetCurrentUser,
  mockCreateClient,
  mockChannelCallbacks,
  mockChannel,
} = vi.hoisted(() => {
  const callbacks: Record<string, (payload: unknown) => void> = {};
  const ch = {
    on: vi.fn((type: string, filter: { event?: string }, cb: (payload: unknown) => void) => {
      callbacks[`${type}:${filter?.event ?? ""}`] = cb;
      return ch;
    }),
    subscribe: vi.fn((cb: (status: string) => void) => {
      queueMicrotask(() => cb("SUBSCRIBED"));
      return ch;
    }),
    track: vi.fn().mockResolvedValue(undefined),
    send: vi.fn().mockResolvedValue(undefined),
    presenceState: vi.fn(() => ({})),
  };
  return {
    mockSignOutAction: vi.fn(),
    mockSendWebPush: vi.fn().mockResolvedValue(undefined),
    mockGetAdminClient: vi.fn(),
    mockGetCurrentUser: vi.fn(),
    mockCreateClient: vi.fn(),
    mockChannelCallbacks: callbacks,
    mockChannel: ch,
  };
});

vi.mock("@/features/auth/actions", () => ({
  signOutAction: mockSignOutAction,
}));

vi.mock("@/features/notifications/web-push", () => ({
  sendWebPushToUsers: mockSendWebPush,
}));

vi.mock("@/lib/supabase/admin", () => ({
  getServerAdminClient: mockGetAdminClient,
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: mockGetCurrentUser,
  createClient: mockCreateClient,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    channel: () => mockChannel,
    removeChannel: vi.fn(),
  }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import { Avatar } from "@/components/ui/avatar";
import { SignOutButton } from "@/features/auth/components/sign-out-button";
import { HoldToDeleteButton } from "@/features/chat/components/hold-to-delete-button";
import { deleteMessageAction } from "@/features/chat/actions";
import { dispatchGroupInviteNotification } from "@/features/notifications/server-dispatch";
import { isEmailProviderConfigured, sendGroupInvitationEmail } from "@/lib/email";

const ORIG_ENV = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(mockChannelCallbacks)) delete mockChannelCallbacks[k];
  process.env = { ...ORIG_ENV };
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  process.env = { ...ORIG_ENV };
});

describe("Avatar safe URL handling (blob: preview support)", () => {
  it("renders local blob: and https:// avatars and rejects javascript:/data: URLs", () => {
    const { rerender } = render(<Avatar src="blob:https://outsee.app/local-1" name="Aarav" />);
    expect(screen.getByRole("img", { name: "Aarav" })).toHaveAttribute(
      "src",
      "blob:https://outsee.app/local-1",
    );

    rerender(<Avatar src="https://cdn.example.com/a.webp" name="Maya" />);
    expect(screen.getByRole("img", { name: "Maya" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/a.webp",
    );

    rerender(<Avatar src="javascript:alert(1)" name="Bad Link" />);
    expect(screen.queryByRole("img", { name: "Bad Link" })).not.toBeInTheDocument();
    expect(screen.getByText("BL")).toBeInTheDocument();

    rerender(<Avatar src="data:image/svg+xml,<svg/>" name="Data Link" />);
    expect(screen.queryByRole("img", { name: "Data Link" })).not.toBeInTheDocument();
  });
});

describe("SignOutButton immediate pending state and error recovery", () => {
  it("shows Signing out… immediately and ignores duplicate clicks", async () => {
    let resolveSignOut!: () => void;
    mockSignOutAction.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSignOut = resolve;
        }),
    );

    render(<SignOutButton />);
    const btn = screen.getByRole("button", { name: /Sign out/i });
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(mockSignOutAction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Signing out…/i })).toBeDisabled();

    await act(async () => {
      resolveSignOut();
    });
  });

  it("shows accessible error message and allows retry when sign-out fails", async () => {
    mockSignOutAction.mockRejectedValueOnce(new Error("Network offline"));

    render(<SignOutButton />);
    fireEvent.click(screen.getByRole("button", { name: /Sign out/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not sign out/i);
    expect(screen.getByRole("button", { name: /Sign out/i })).toBeEnabled();
  });

  it("ignores NEXT_REDIRECT digest errors without showing a false error", async () => {
    const redirectErr = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/;307;",
    });
    mockSignOutAction.mockRejectedValueOnce(redirectErr);

    render(<SignOutButton />);
    fireEvent.click(screen.getByRole("button", { name: /Sign out/i }));

    await waitFor(() => {
      expect(mockSignOutAction).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Email provider abstraction (Resend)", () => {
  it("reports not_configured cleanly without claiming email was sent", async () => {
    expect(isEmailProviderConfigured()).toBe(false);
    const res = await sendGroupInvitationEmail({
      to: "new@example.com",
      groupName: "Summit Crew",
      inviterName: "Aarav",
      inviteUrl: "https://outsee.app/auth/sign-up",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("not_configured");
    }
  });

  it("sends HTML-escaped invitation email and returns provider ID on acceptance", async () => {
    process.env.RESEND_API_KEY = "re_test_dummy_key_not_real";
    process.env.EMAIL_FROM = "Outsee <invites@outsee.app>";
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: "email-123" }),
    });
    vi.stubGlobal("fetch", mockFetch);

    expect(isEmailProviderConfigured()).toBe(true);
    const res = await sendGroupInvitationEmail({
      to: "new@example.com",
      groupName: "Peak <Script>",
      inviterName: 'Aarav "Ace"',
      inviteUrl: "https://outsee.app/auth/sign-up?next=%2Fgroups",
      note: "Bring <b>snacks</b>",
    });

    expect(res).toEqual({ ok: true, id: "email-123" });
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { html: string };
    expect(body.html).toContain("Peak &lt;Script&gt;");
    expect(body.html).toContain("Aarav &quot;Ace&quot;");
    expect(body.html).toContain("Bring &lt;b&gt;snacks&lt;/b&gt;");
    expect(body.html).not.toContain("<Script>");
  });

  it("rejects non-http invite URLs and handles provider HTTP failures", async () => {
    process.env.RESEND_API_KEY = "re_test_dummy_key_not_real";
    process.env.EMAIL_FROM = "Outsee <invites@outsee.app>";
    const badUrl = await sendGroupInvitationEmail({
      to: "new@example.com",
      groupName: "Crew",
      inviterName: "Aarav",
      inviteUrl: "javascript:alert(1)",
    });
    expect(badUrl.ok).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
      }),
    );
    const rejected = await sendGroupInvitationEmail({
      to: "new@example.com",
      groupName: "Crew",
      inviterName: "Aarav",
      inviteUrl: "https://outsee.app/auth/sign-up",
    });
    expect(rejected).toEqual({
      ok: false,
      reason: "provider_error",
      error: "Email provider rejected request (HTTP 422).",
    });
  });
});

describe("dispatchGroupInviteNotification (existing member vs non-member)", () => {
  it("creates deduplicated in-app notification + push for existing member and does not send email", async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ error: null });
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);

    mockGetAdminClient.mockReturnValue({
      auth: {
        admin: {
          listUsers: vi.fn().mockResolvedValue({
            data: { users: [{ id: "user-existing", email: "maya@example.com" }] },
            error: null,
          }),
        },
      },
      from: (table: string) => {
        if (table === "groups") {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { name: "Weekend Trekking" } }) }),
            }),
          };
        }
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { display_name: "Alex" } }) }),
            }),
          };
        }
        if (table === "group_invitations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    order: () => ({
                      limit: () => ({ maybeSingle: async () => ({ data: { id: "inv-99" } }) }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "notification_preferences") {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { invites_enabled: true } }) }),
            }),
          };
        }
        if (table === "notifications") {
          return { upsert: upsertSpy };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await dispatchGroupInviteNotification({
      groupId: "11111111-1111-4111-8111-111111111111",
      invitedEmail: "maya@example.com",
      inviterId: "user-alex",
      note: "Come hike!",
    });

    expect(res).toEqual({ created: 1, channel: "in_app", emailSent: false });
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "user-existing",
        type: "group_invite",
        href: "/notifications",
        entity_id: "inv-99",
        dedupe_key: "invite:inv-99:user-existing",
        body: "Come hike!",
      }),
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );
    expect(mockSendWebPush).toHaveBeenCalledTimes(1);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("uses email path for non-member emails and reports email_not_configured honestly", async () => {
    mockGetAdminClient.mockReturnValue({
      auth: {
        admin: {
          listUsers: vi.fn().mockResolvedValue({ data: { users: [] }, error: null }),
        },
      },
      from: (table: string) => {
        if (table === "groups") {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { name: "Weekend Trekking" } }) }),
            }),
          };
        }
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: { display_name: "Alex" } }) }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await dispatchGroupInviteNotification({
      groupId: "11111111-1111-4111-8111-111111111111",
      invitedEmail: "stranger@example.com",
      inviterId: "user-alex",
    });

    expect(res.channel).toBe("email_not_configured");
    expect(res.emailSent).toBe(false);
    expect(mockSendWebPush).not.toHaveBeenCalled();
  });
});

describe("HoldToDeleteButton deliberate hold gesture", () => {
  it("never deletes on short tap and resets on pointerLeave or pointerCancel", () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<HoldToDeleteButton holdDurationMs={1200} onConfirmDelete={onConfirm} />);

    const btn = screen.getByRole("button", { name: /Hold to delete/i });
    fireEvent.pointerDown(btn, { button: 0, pointerType: "touch", pointerId: 1 });
    expect(btn).toHaveAttribute("data-hold-state", "holding");

    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.pointerUp(btn);
    expect(btn).toHaveAttribute("data-hold-state", "idle");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    // Pointer leave cancels
    fireEvent.pointerDown(btn, { button: 0, pointerType: "mouse", pointerId: 2 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerLeave(btn);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    // Pointer cancel cancels
    fireEvent.pointerDown(btn, { button: 0, pointerType: "touch", pointerId: 3 });
    fireEvent.pointerCancel(btn);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("triggers deletion once after full hold duration and supports keyboard Space hold", async () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<HoldToDeleteButton holdDurationMs={1200} onConfirmDelete={onConfirm} />);

    const btn = screen.getByRole("button", { name: /Hold to delete/i });
    fireEvent.keyDown(btn, { key: " " });
    expect(btn).toHaveAttribute("data-hold-state", "holding");

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn).toHaveAttribute("data-hold-state", "idle");
  });
});

describe("deleteMessageAction ownership + Storage removal order", () => {
  const MSG_ID = "11111111-1111-4111-8111-111111111111";
  const CONV_ID = "22222222-2222-4222-8222-222222222222";
  const OWNER = "33333333-3333-4333-8333-333333333333";

  it("rejects deletion by non-owner without touching Storage", async () => {
    const removeSpy = vi.fn();
    mockGetCurrentUser.mockResolvedValue({ id: OWNER });
    mockCreateClient.mockResolvedValue({
      storage: { from: () => ({ remove: removeSpy }) },
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: MSG_ID,
                  sender_id: "44444444-4444-4444-8444-444444444444",
                  kind: "voice",
                  deleted_at: null,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    const res = await deleteMessageAction(MSG_ID, CONV_ID);
    expect(res.ok).toBe(false);
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it("removes Storage objects BEFORE deleting metadata or soft-deleting the message", async () => {
    const callOrder: string[] = [];
    mockGetCurrentUser.mockResolvedValue({ id: OWNER });
    mockCreateClient.mockResolvedValue({
      storage: {
        from: (bucket: string) => ({
          remove: async (paths: string[]) => {
            callOrder.push(`storage:${bucket}:${paths.join(",")}`);
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === "messages") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: MSG_ID, sender_id: OWNER, kind: "voice", deleted_at: null },
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    select: () => ({
                      maybeSingle: async () => {
                        callOrder.push("messages:soft-delete");
                        return { data: { id: MSG_ID }, error: null };
                      },
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "message_attachments") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [{ id: "att-1", storage_path: `${CONV_ID}/clip.webm` }],
                }),
              }),
            }),
            delete: () => ({
              eq: () => ({
                eq: async () => {
                  callOrder.push("message_attachments:delete");
                  return { error: null };
                },
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await deleteMessageAction(MSG_ID, CONV_ID);
    expect(res).toEqual({ ok: true, data: { deletedStorageObjects: 1 } });
    expect(callOrder).toEqual([
      `storage:chat-media:${CONV_ID}/clip.webm`,
      "message_attachments:delete",
      "messages:soft-delete",
    ]);
  });

  it("aborts DB soft-delete when Storage removal returns a real error", async () => {
    const updateSpy = vi.fn();
    mockGetCurrentUser.mockResolvedValue({ id: OWNER });
    mockCreateClient.mockResolvedValue({
      storage: {
        from: () => ({
          remove: async () => ({ error: { message: "Temporary storage outage" } }),
        }),
      },
      from: (table: string) => {
        if (table === "messages") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: MSG_ID, sender_id: OWNER, kind: "voice", deleted_at: null },
                    error: null,
                  }),
                }),
              }),
            }),
            update: updateSpy,
          };
        }
        if (table === "message_attachments") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [{ id: "att-1", storage_path: `${CONV_ID}/clip.webm` }],
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await deleteMessageAction(MSG_ID, CONV_ID);
    expect(res.ok).toBe(false);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
