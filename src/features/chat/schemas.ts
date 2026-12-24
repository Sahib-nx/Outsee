import { z } from "zod";

export const ALLOWED_CHAT_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export const ALLOWED_CHAT_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;

export const ALLOWED_CHAT_AUDIO_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
] as const;

export const ALLOWED_CHAT_DOC_TYPES = ["application/pdf", "text/plain", "text/csv"] as const;

export const ALLOWED_CHAT_MEDIA_TYPES = [
  ...ALLOWED_CHAT_IMAGE_TYPES,
  ...ALLOWED_CHAT_VIDEO_TYPES,
  ...ALLOWED_CHAT_AUDIO_TYPES,
  ...ALLOWED_CHAT_DOC_TYPES,
] as const;

export const MAX_CHAT_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_CHAT_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_CHAT_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CHAT_DOC_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VOICE_DURATION_SECONDS = 180; // 3 min

export const ALLOWED_REACTION_EMOJIS = ["👍", "❤️", "😂", "🔥", "🎉", "👏", "🙌", "😮"] as const;

export const sendMessageSchema = z.object({
  conversationId: z.string().uuid(),
  body: z.string().trim().min(1, "Message cannot be empty").max(4000),
  replyToId: z.string().uuid().optional().nullable(),
  clientRequestId: z.string().min(6).max(80).optional(),
});

export const editMessageSchema = z.object({
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  body: z.string().trim().min(1, "Message cannot be empty").max(4000),
});

export const toggleReactionSchema = z.object({
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  emoji: z.string().min(1).max(16),
});

export const convertMessageSchema = z.object({
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
  outingId: z.string().uuid(),
  actionType: z.enum(["checklist_item", "equipment_item", "food_item", "task", "expense_draft"]),
  title: z.string().trim().min(1, "Enter a title").max(140),
  category: z.string().trim().max(40).optional(),
  quantity: z.coerce.number().int().min(1).max(999).optional(),
});

export function classifyAttachment(mimeType: string): {
  kind: "image" | "video" | "audio" | "document";
  maxBytes: number;
  ext: string;
} | null {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if ((ALLOWED_CHAT_IMAGE_TYPES as readonly string[]).includes(normalized)) {
    const ext = normalized === "image/jpeg" ? "jpg" : normalized.split("/")[1] || "png";
    return { kind: "image", maxBytes: MAX_CHAT_IMAGE_BYTES, ext };
  }
  if ((ALLOWED_CHAT_VIDEO_TYPES as readonly string[]).includes(normalized)) {
    return {
      kind: "video",
      maxBytes: MAX_CHAT_VIDEO_BYTES,
      ext: normalized === "video/webm" ? "webm" : "mp4",
    };
  }
  if ((ALLOWED_CHAT_AUDIO_TYPES as readonly string[]).includes(normalized)) {
    const extMap: Record<string, string> = {
      "audio/webm": "webm",
      "audio/ogg": "ogg",
      "audio/mp4": "m4a",
      "audio/mpeg": "mp3",
      "audio/wav": "wav",
    };
    return {
      kind: "audio",
      maxBytes: MAX_CHAT_AUDIO_BYTES,
      ext: extMap[normalized] ?? "webm",
    };
  }
  if ((ALLOWED_CHAT_DOC_TYPES as readonly string[]).includes(normalized)) {
    const extMap: Record<string, string> = {
      "application/pdf": "pdf",
      "text/plain": "txt",
      "text/csv": "csv",
    };
    return {
      kind: "document",
      maxBytes: MAX_CHAT_DOC_BYTES,
      ext: extMap[normalized] ?? "pdf",
    };
  }
  return null;
}
