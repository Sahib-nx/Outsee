import { z } from "zod";

export const notificationPreferencesSchema = z.object({
  messagesEnabled: z.boolean(),
  repliesMentionsEnabled: z.boolean(),
  invitesEnabled: z.boolean(),
  outingUpdatesEnabled: z.boolean(),
  tasksEnabled: z.boolean(),
  expensesEnabled: z.boolean(),
  pushEnabled: z.boolean(),
});

export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .refine((v) => v.startsWith("https://"), "Push endpoint must use HTTPS"),
  keys: z.object({
    p256dh: z.string().min(16).max(200),
    auth: z.string().min(8).max(100),
  }),
});
