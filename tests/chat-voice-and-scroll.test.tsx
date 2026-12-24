import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  computePreservedScrollTop,
  isNearBottom,
  mergeIncomingRealtimeMessage,
  prependOlderMessages,
  reconcileOptimisticMessage,
  type ReconcilableMessage,
} from "@/features/chat/chat-state";

const {
  mockUploadChatAttachment,
  mockSendMessage,
  mockLoadOlderMessages,
  mockDeleteMessage,
  mockMarkRead,
  mockChannelCallbacks,
  mockChannel,
} = vi.hoisted(() => {
  const callbacks: Record<string, (payload: unknown) => void> = {};
  const ch = {
    on: vi.fn((type: string, filter: { event?: string }, cb: (payload: unknown) => void) => {
      const key = `${type}:${filter?.event ?? ""}`;
      callbacks[key] = cb;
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
    mockUploadChatAttachment: vi.fn(),
    mockSendMessage: vi.fn(),
    mockLoadOlderMessages: vi.fn(),
    mockDeleteMessage: vi.fn(),
    mockMarkRead: vi.fn().mockResolvedValue(undefined),
    mockChannelCallbacks: callbacks,
    mockChannel: ch,
  };
});

vi.mock("@/features/chat/actions", () => ({
  uploadChatAttachmentAction: mockUploadChatAttachment,
  sendMessageAction: mockSendMessage,
  loadOlderMessagesAction: mockLoadOlderMessages,
  markConversationReadAction: mockMarkRead,
  editMessageAction: vi.fn(),
  deleteMessageAction: mockDeleteMessage,
  toggleReactionAction: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    channel: () => mockChannel,
    removeChannel: vi.fn(),
  }),
}));

vi.mock("@/features/chat/components/voice-recorder", () => ({
  VoiceRecorder: ({
    onSend,
    onCancel,
  }: {
    onSend: (file: File, duration: number) => Promise<boolean>;
    onCancel: () => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        const f = new File([new Uint8Array([1, 2, 3, 4])], "voice-test.webm", {
          type: "audio/webm",
        });
        void onSend(f, 5);
        onCancel();
      }}
    >
      Mock Send Voice
    </button>
  ),
}));

import { ChatRoom } from "@/features/chat/components/chat-room";

const CONV_ID = "11111111-1111-4111-8111-111111111111";
const USER_ME = "22222222-2222-4222-8222-222222222222";
const USER_PEER = "33333333-3333-4333-8333-333333333333";

function makeBaseBundle(messages: Parameters<typeof ChatRoom>[0]["initial"]["messages"] = []) {
  return {
    conversationId: CONV_ID,
    title: "Ridge Crew Chat",
    messages,
    hasMore: false,
    oldestCursor: null,
    unreadCount: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(mockChannelCallbacks)) delete mockChannelCallbacks[k];
  global.URL.createObjectURL = vi.fn(() => "blob:mock-voice-url");
  global.URL.revokeObjectURL = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
});

describe("chat-state pure helpers (deduplication & scroll math)", () => {
  it("detects near-bottom within threshold and preserves scroll position when prepending", () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 500 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 100, clientHeight: 500 })).toBe(false);
    expect(computePreservedScrollTop(800, 120, 1450)).toBe(770);
    expect(computePreservedScrollTop(800, 0, 800)).toBe(0);
  });

  it("reconciles optimistic message and removes prior Realtime duplicate", () => {
    const tempId = "temp-voice-1";
    const list: ReconcilableMessage[] = [
      {
        id: tempId,
        clientRequestId: tempId,
        createdAt: "2026-12-24T00:00:00Z",
        deliveryStatus: "uploading",
        attachments: [{ id: "local-att" }],
      },
      {
        id: "db-msg-1",
        clientRequestId: tempId,
        createdAt: "2026-12-24T00:00:01Z",
        deliveryStatus: "sent",
        attachments: [],
      },
    ];
    const next = reconcileOptimisticMessage(list, tempId, {
      id: "db-msg-1",
      clientRequestId: tempId,
      createdAt: "2026-12-24T00:00:01Z",
      deliveryStatus: "sent",
      attachments: [{ id: "real-att" }],
    });
    expect(next).toHaveLength(1);
    expect(next[0]?.id).toBe("db-msg-1");
    expect(next[0]?.deliveryStatus).toBe("sent");
    expect(next[0]?.attachments).toEqual([{ id: "real-att" }]);
  });

  it("deduplicates Realtime INSERT racing ahead of upload confirmation while keeping optimistic player", () => {
    const tempId = "temp-voice-2";
    const current: ReconcilableMessage[] = [
      {
        id: tempId,
        clientRequestId: tempId,
        createdAt: "2026-12-24T00:00:00Z",
        deliveryStatus: "uploading",
        attachments: [{ id: "local-blob-att" }],
      },
    ];
    const merged = mergeIncomingRealtimeMessage(current, {
      id: "db-msg-2",
      clientRequestId: tempId,
      createdAt: "2026-12-24T00:00:01Z",
      deliveryStatus: "sent",
      attachments: [],
    });
    expect(merged.isDuplicate).toBe(true);
    expect(merged.messages).toHaveLength(1);
    expect(merged.messages[0]?.id).toBe("db-msg-2");
    expect(merged.messages[0]?.attachments).toEqual([{ id: "local-blob-att" }]);
    expect(merged.messages[0]?.deliveryStatus).toBe("uploading");

    const dupById = mergeIncomingRealtimeMessage(merged.messages, {
      id: "db-msg-2",
      createdAt: "2026-12-24T00:00:01Z",
      deliveryStatus: "sent",
      attachments: [],
    });
    expect(dupById.isDuplicate).toBe(true);
    expect(dupById.messages).toHaveLength(1);
  });

  it("prepends older messages without duplicating existing IDs", () => {
    const merged = prependOlderMessages([{ id: "m2" }, { id: "m3" }], [{ id: "m1" }, { id: "m2" }]);
    expect(merged.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });
});

describe("ChatRoom instant voice delivery, retry, dedup & smart scrolling", () => {
  it("shows optimistic voice message immediately, updates to Sent on upload success, and auto-scrolls", async () => {
    let resolveUpload!: (v: unknown) => void;
    mockUploadChatAttachment.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    );

    render(
      <ChatRoom
        initial={makeBaseBundle([])}
        currentUserId={USER_ME}
        currentUserName="Aarav"
        aiEnabledInChat={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Record voice message" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock Send Voice" }));

    // Immediately visible with AudioPlayer & Uploading… status (no reload required)
    expect(await screen.findByRole("button", { name: "Play voice message" })).toBeInTheDocument();
    expect(screen.getByText("Uploading…")).toBeInTheDocument();
    // Internal container scrollTo must be used — never outer scrollIntoView which drags composer under MobileBottomNav
    expect(Element.prototype.scrollTo).toHaveBeenCalled();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

    // Even if Realtime INSERT arrives BEFORE upload action resolves, no duplicate appears
    act(() => {
      const formData = mockUploadChatAttachment.mock.calls[0]?.[0] as FormData;
      const clientRequestId = String(formData.get("clientRequestId"));
      mockChannelCallbacks["postgres_changes:INSERT"]?.({
        new: {
          id: "db-voice-100",
          conversation_id: CONV_ID,
          sender_id: USER_ME,
          kind: "voice",
          body: null,
          reply_to_id: null,
          client_request_id: clientRequestId,
          edited_at: null,
          deleted_at: null,
          created_at: "2026-12-24T01:00:00Z",
        },
      });
    });
    expect(screen.getAllByRole("button", { name: "Play voice message" })).toHaveLength(1);

    // Resolve upload -> reconciles to Sent with signed playback URL
    await act(async () => {
      resolveUpload({
        ok: true,
        data: {
          messageId: "db-voice-100",
          createdAt: "2026-12-24T01:00:00Z",
          signedUrl: "https://example.supabase.co/storage/v1/object/sign/chat-media/voice.webm",
          expiresAt: "2026-12-26T01:00:00Z",
          attachment: {
            id: "att-100",
            kind: "audio",
            fileName: "voice-test.webm",
            mimeType: "audio/webm",
            sizeBytes: 4,
            durationSeconds: 5,
            expiresAt: "2026-12-26T01:00:00Z",
            signedUrl: "https://example.supabase.co/storage/v1/object/sign/chat-media/voice.webm",
          },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText("Sent")).toBeInTheDocument();
    });
    expect(screen.getAllByRole("button", { name: "Play voice message" })).toHaveLength(1);
    expect(global.URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-voice-url");
  });

  it("shows Retry and Cancel on failed voice upload and reuses the same clientRequestId on retry", async () => {
    mockUploadChatAttachment
      .mockResolvedValueOnce({ ok: false, error: "Network dropped." })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          messageId: "db-voice-200",
          createdAt: "2026-12-24T01:02:00Z",
          signedUrl: "https://example.supabase.co/signed.webm",
          expiresAt: null,
          attachment: {
            id: "att-200",
            kind: "audio",
            fileName: "voice-test.webm",
            mimeType: "audio/webm",
            sizeBytes: 4,
            durationSeconds: 5,
            expiresAt: null,
            signedUrl: "https://example.supabase.co/signed.webm",
          },
        },
      });

    render(
      <ChatRoom
        initial={makeBaseBundle([])}
        currentUserId={USER_ME}
        currentUserName="Aarav"
        aiEnabledInChat={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Record voice message" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock Send Voice" }));

    expect(await screen.findByText("Failed — Retry")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    const firstReqId = String(
      (mockUploadChatAttachment.mock.calls[0]?.[0] as FormData).get("clientRequestId"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Failed — Retry" }));
    await waitFor(() => {
      expect(screen.getByText("Sent")).toBeInTheDocument();
    });

    const retryReqId = String(
      (mockUploadChatAttachment.mock.calls[1]?.[0] as FormData).get("clientRequestId"),
    );
    expect(retryReqId).toBe(firstReqId);
    expect(screen.getAllByRole("button", { name: "Play voice message" })).toHaveLength(1);
  });

  it("auto-scrolls for incoming messages near bottom, but shows New messages button when scrolled up", async () => {
    const initialMsgs = [
      {
        id: "m-1",
        conversationId: CONV_ID,
        senderId: USER_PEER,
        senderName: "Maya",
        senderAvatarUrl: null,
        kind: "text" as const,
        body: "Earlier message",
        replyToId: null,
        replyPreview: null,
        editedAt: null,
        deletedAt: null,
        createdAt: "2026-12-24T00:00:00Z",
        attachments: [],
        reactions: [],
        actionLinks: [],
      },
    ];

    const { container } = render(
      <ChatRoom
        initial={makeBaseBundle(initialMsgs)}
        currentUserId={USER_ME}
        currentUserName="Aarav"
        aiEnabledInChat={false}
      />,
    );

    const scrollContainer = container.querySelector(".overflow-y-auto")!;
    expect(scrollContainer).toHaveClass("overscroll-y-contain");
    expect(scrollContainer).toHaveClass("touch-pan-y");

    // 1. User is near the bottom -> incoming message auto-scrolls inside container only
    vi.mocked(Element.prototype.scrollTo).mockClear();
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    act(() => {
      mockChannelCallbacks["postgres_changes:INSERT"]?.({
        new: {
          id: "m-2",
          conversation_id: CONV_ID,
          sender_id: USER_PEER,
          kind: "text",
          body: "Near bottom incoming",
          reply_to_id: null,
          edited_at: null,
          deleted_at: null,
          created_at: "2026-12-24T00:01:00Z",
        },
      });
    });
    expect(await screen.findByText("Near bottom incoming")).toBeInTheDocument();
    expect(Element.prototype.scrollTo).toHaveBeenCalled();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

    // 2. Simulate user scrolled up reading older messages
    Object.defineProperty(scrollContainer, "scrollHeight", { value: 1200, configurable: true });
    Object.defineProperty(scrollContainer, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(scrollContainer, "scrollTop", { value: 100, configurable: true });
    fireEvent.scroll(scrollContainer);

    vi.mocked(Element.prototype.scrollTo).mockClear();
    act(() => {
      mockChannelCallbacks["postgres_changes:INSERT"]?.({
        new: {
          id: "m-3",
          conversation_id: CONV_ID,
          sender_id: USER_PEER,
          kind: "text",
          body: "Scrolled up incoming",
          reply_to_id: null,
          edited_at: null,
          deleted_at: null,
          created_at: "2026-12-24T00:02:00Z",
        },
      });
    });

    expect(await screen.findByText("Scrolled up incoming")).toBeInTheDocument();
    // Must NOT yank user down to bottom
    expect(Element.prototype.scrollTo).not.toHaveBeenCalled();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    const newMsgBtn = screen.getByRole("button", { name: /New messages \(1\)/i });
    expect(newMsgBtn).toBeInTheDocument();

    // Clicking New messages scrolls to latest & clears counter
    fireEvent.click(newMsgBtn);
    expect(Element.prototype.scrollTo).toHaveBeenCalled();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /New messages/i })).not.toBeInTheDocument();
  });

  it("preserves scroll position when loading earlier messages", async () => {
    mockLoadOlderMessages.mockResolvedValueOnce({
      conversationId: CONV_ID,
      title: "Ridge Crew Chat",
      hasMore: false,
      oldestCursor: null,
      unreadCount: 0,
      messages: [
        {
          id: "m-0",
          conversationId: CONV_ID,
          senderId: USER_PEER,
          senderName: "Maya",
          senderAvatarUrl: null,
          kind: "text",
          body: "Oldest loaded",
          replyToId: null,
          replyPreview: null,
          editedAt: null,
          deletedAt: null,
          createdAt: "2026-12-23T23:59:00Z",
          attachments: [],
          reactions: [],
          actionLinks: [],
        },
      ],
    });

    const { container } = render(
      <ChatRoom
        initial={{
          ...makeBaseBundle([
            {
              id: "m-1",
              conversationId: CONV_ID,
              senderId: USER_PEER,
              senderName: "Maya",
              senderAvatarUrl: null,
              kind: "text",
              body: "Current message",
              replyToId: null,
              replyPreview: null,
              editedAt: null,
              deletedAt: null,
              createdAt: "2026-12-24T00:00:00Z",
              attachments: [],
              reactions: [],
              actionLinks: [],
            },
          ]),
          hasMore: true,
          oldestCursor: "2026-12-24T00:00:00Z",
        }}
        currentUserId={USER_ME}
        currentUserName="Aarav"
        aiEnabledInChat={false}
      />,
    );

    const scrollContainer = container.querySelector(".overflow-y-auto")!;
    let currentScrollHeight = 600;
    let scrollTopValue = 150;
    Object.defineProperty(scrollContainer, "scrollHeight", {
      get: () => currentScrollHeight,
      configurable: true,
    });
    Object.defineProperty(scrollContainer, "scrollTop", {
      get: () => scrollTopValue,
      set: (v: number) => {
        scrollTopValue = v;
      },
      configurable: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    currentScrollHeight = 950; // simulate +350px prepended older messages

    expect(await screen.findByText("Oldest loaded")).toBeInTheDocument();
    expect(scrollTopValue).toBe(500); // 150 + (950 - 600)
  });

  it("uses HoldToDeleteButton on voice messages, keeps message intact on error, and removes on success", async () => {
    vi.useFakeTimers();
    const voiceMsg = {
      id: "v-1",
      conversationId: CONV_ID,
      senderId: USER_ME,
      senderName: "Aarav",
      senderAvatarUrl: null,
      kind: "voice" as const,
      body: null,
      replyToId: null,
      replyPreview: null,
      editedAt: null,
      deletedAt: null,
      createdAt: "2026-12-24T00:00:00Z",
      attachments: [
        {
          id: "att-v1",
          kind: "audio" as const,
          fileName: "clip.webm",
          mimeType: "audio/webm",
          sizeBytes: 1200,
          durationSeconds: 4,
          expiresAt: null,
          signedUrl: "https://example.supabase.co/clip.webm",
        },
      ],
      reactions: [],
      actionLinks: [],
    };

    const { container } = render(
      <ChatRoom
        initial={makeBaseBundle([voiceMsg])}
        currentUserId={USER_ME}
        currentUserName="Aarav"
        aiEnabledInChat={false}
      />,
    );

    // Mobile composer height class & shrink-0 footer prevent clipping under MobileBottomNav
    expect(container.firstElementChild?.className).toContain("h-[calc(100dvh-13rem)]");
    expect(container.querySelector("form")?.className).toContain("shrink-0");

    const holdBtn = screen.getByRole("button", { name: /Hold to delete/i });
    expect(holdBtn).toBeInTheDocument();

    // Short tap must NOT call deleteMessageAction
    fireEvent.pointerDown(holdBtn, { button: 0, pointerType: "touch", pointerId: 1 });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.pointerUp(holdBtn);
    expect(mockDeleteMessage).not.toHaveBeenCalled();

    // Full hold failing keeps message intact & surfaces error
    mockDeleteMessage.mockResolvedValueOnce({ ok: false, error: "Storage busy." });
    fireEvent.pointerDown(holdBtn, { button: 0, pointerType: "touch", pointerId: 2 });
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(mockDeleteMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Storage busy.");
    expect(screen.queryByText("Message deleted")).not.toBeInTheDocument();

    // Retry full hold succeeding marks message deleted immediately
    mockDeleteMessage.mockResolvedValueOnce({ ok: true, data: { deletedStorageObjects: 1 } });
    fireEvent.pointerDown(holdBtn, { button: 0, pointerType: "touch", pointerId: 3 });
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(mockDeleteMessage).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Message deleted")).toBeInTheDocument();
    vi.useRealTimers();
  });
});
