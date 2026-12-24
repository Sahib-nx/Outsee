import { describe, expect, it } from "vitest";
import {
  extractMentionedUserIds,
  planMessageNotifications,
} from "@/features/notifications/mention-parser";
import { isWebPushConfigured } from "@/features/notifications/web-push";

describe("Notification recipient planning, mentions, preferences & dedupe", () => {
  const members = [
    {
      userId: "u-sender",
      displayName: "Alice Trail",
      muted: false,
      messagesEnabled: true,
      repliesMentionsEnabled: true,
    },
    {
      userId: "u-bob",
      displayName: "Bob Ridge",
      muted: false,
      messagesEnabled: true,
      repliesMentionsEnabled: true,
    },
    {
      userId: "u-carol",
      displayName: "Carol Camp",
      muted: true,
      messagesEnabled: true,
      repliesMentionsEnabled: true,
    },
    {
      userId: "u-dan",
      displayName: "Dan Peak",
      muted: false,
      messagesEnabled: false,
      repliesMentionsEnabled: true,
    },
    {
      userId: "u-eve",
      displayName: "Eve Lake",
      muted: false,
      messagesEnabled: false,
      repliesMentionsEnabled: false,
    },
  ];

  it("extracts @mentions accurately and excludes the sender", () => {
    const ids = extractMentionedUserIds(
      "Hey @alice and @Dan, can @bob bring water?",
      members,
      "u-sender",
    );
    expect(ids.has("u-sender")).toBe(false);
    expect(ids.has("u-dan")).toBe(true);
    expect(ids.has("u-bob")).toBe(true);
    expect(ids.has("u-carol")).toBe(false);
  });

  it("never notifies sender, skips muted members, respects preferences, and avoids duplicate alerts", () => {
    const mentioned = new Set(["u-bob", "u-dan", "u-eve"]);
    const planned = planMessageNotifications({
      messageId: "msg-123",
      senderId: "u-sender",
      replyToSenderId: "u-bob",
      mentionedUserIds: mentioned,
      members,
    });

    // u-sender excluded
    expect(planned.find((p) => p.userId === "u-sender")).toBeUndefined();
    // u-carol muted
    expect(planned.find((p) => p.userId === "u-carol")).toBeUndefined();
    // u-bob gets ONLY 'reply' (not duplicate 'mention' or 'message')
    expect(planned.filter((p) => p.userId === "u-bob")).toEqual([
      { userId: "u-bob", type: "reply", dedupeKey: "msg:msg-123:reply:u-bob" },
    ]);
    // u-dan disabled messages but allowed mentions -> gets 'mention'
    expect(planned.filter((p) => p.userId === "u-dan")).toEqual([
      { userId: "u-dan", type: "mention", dedupeKey: "msg:msg-123:mention:u-dan" },
    ]);
    // u-eve disabled both -> excluded
    expect(planned.find((p) => p.userId === "u-eve")).toBeUndefined();
  });

  it("reports Web Push as unconfigured when VAPID keys are absent", () => {
    const prevPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const prevPriv = process.env.VAPID_PRIVATE_KEY;
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    expect(isWebPushConfigured()).toBe(false);

    if (prevPub !== undefined) process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = prevPub;
    if (prevPriv !== undefined) process.env.VAPID_PRIVATE_KEY = prevPriv;
  });
});
