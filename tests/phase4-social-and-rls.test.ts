import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { suggestActionFromMessage } from "@/features/chat/action-suggestions";
import {
  classifyAttachment,
  convertMessageSchema,
  editMessageSchema,
  sendMessageSchema,
  toggleReactionSchema,
} from "@/features/chat/schemas";
import {
  notificationPreferencesSchema,
  pushSubscriptionSchema,
} from "@/features/notifications/schemas";

const UUID_1 = "550e8400-e29b-41d4-a716-446655440020";
const UUID_2 = "550e8400-e29b-41d4-a716-446655440021";
const UUID_3 = "550e8400-e29b-41d4-a716-446655440022";

const phase4Sql = fs.readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/20261224000003_phase4_social_and_realtime.sql"),
  "utf8",
);
const chatMediaSql = fs.readFileSync(
  path.resolve(process.cwd(), "supabase/migrations/20261224000004_storage_chat_media.sql"),
  "utf8",
);

describe("Phase 4 social, chat, voice/media, notifications & RLS", () => {
  it("validates chat message, edit, reaction, and conversion schemas", () => {
    expect(
      sendMessageSchema.safeParse({ conversationId: UUID_1, body: "See you at 6 AM!" }).success,
    ).toBe(true);
    expect(sendMessageSchema.safeParse({ conversationId: UUID_1, body: "   " }).success).toBe(
      false,
    );
    expect(
      editMessageSchema.safeParse({ messageId: UUID_2, conversationId: UUID_1, body: "Updated" })
        .success,
    ).toBe(true);
    expect(
      toggleReactionSchema.safeParse({ messageId: UUID_2, conversationId: UUID_1, emoji: "🔥" })
        .success,
    ).toBe(true);
    expect(
      convertMessageSchema.safeParse({
        messageId: UUID_2,
        conversationId: UUID_1,
        outingId: UUID_3,
        actionType: "equipment_item",
        title: "3-person tent",
      }).success,
    ).toBe(true);
  });

  it("classifies allowed chat media and voice attachments safely", () => {
    expect(classifyAttachment("image/jpeg")?.kind).toBe("image");
    expect(classifyAttachment("audio/webm;codecs=opus")?.kind).toBe("audio");
    expect(classifyAttachment("video/mp4")?.kind).toBe("video");
    expect(classifyAttachment("application/pdf")?.kind).toBe("document");
    expect(classifyAttachment("application/x-msdownload")).toBeNull();
    expect(classifyAttachment("text/html")).toBeNull();
  });

  it("deterministically suggests outing actions without auto-creating financial records", () => {
    expect(suggestActionFromMessage("I'll bring the tent")?.actionType).toBe("equipment_item");
    expect(suggestActionFromMessage("Someone should buy water")?.actionType).toBe("food_item");
    expect(suggestActionFromMessage("We need another first-aid kit")?.actionType).toBe(
      "checklist_item",
    );
    expect(suggestActionFromMessage("Let's meet at 7 AM")?.actionType).toBe("task");

    const exp = suggestActionFromMessage("I paid ₹500 for snacks");
    expect(exp?.actionType).toBe("expense_draft");
    expect(exp?.detectedAmount).toBe("500");

    expect(suggestActionFromMessage("hi")).toBeNull();
  });

  it("validates notification preferences and HTTPS-only push subscriptions", () => {
    expect(
      notificationPreferencesSchema.safeParse({
        messagesEnabled: true,
        repliesMentionsEnabled: true,
        invitesEnabled: true,
        outingUpdatesEnabled: true,
        tasksEnabled: true,
        expensesEnabled: true,
        pushEnabled: false,
      }).success,
    ).toBe(true);

    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: "http://insecure.example/push",
        keys: { p256dh: "a".repeat(20), auth: "b".repeat(12) },
      }).success,
    ).toBe(false);

    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: "https://fcm.googleapis.com/fcm/send/example-token",
        keys: { p256dh: "a".repeat(24), auth: "b".repeat(12) },
      }).success,
    ).toBe(true);
  });

  it("enables RLS on every Phase 4 table, protects private storage, and enables Realtime safely", () => {
    const tables = [
      "conversations",
      "conversation_members",
      "messages",
      "message_attachments",
      "message_reactions",
      "message_action_links",
      "notifications",
      "notification_preferences",
      "push_subscriptions",
    ];
    for (const table of tables) {
      expect(phase4Sql).toContain(`alter table public.${table} enable row level security;`);
    }
    expect(phase4Sql).toContain("unique (message_id, action_type)");
    expect(phase4Sql).toContain("from public, anon;");
    expect(phase4Sql).toContain("supabase_realtime add table public.messages");
    expect(phase4Sql).toContain("supabase_realtime add table public.notifications");
    expect(chatMediaSql).toContain("false, -- Strictly private");
    expect(chatMediaSql).toContain("public.is_conversation_member");
  });
});
