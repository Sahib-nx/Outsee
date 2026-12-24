import { z } from "zod";

export const EXPENSE_CATEGORIES = [
  { value: "transport", label: "Transport" },
  { value: "food", label: "Food" },
  { value: "stay", label: "Stay" },
  { value: "gear", label: "Gear" },
  { value: "permits", label: "Permits" },
  { value: "activities", label: "Activities" },
  { value: "other", label: "Other" },
] as const;

export const ALLOWED_RECEIPT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export const MAX_RECEIPT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const createExpenseSchema = z.object({
  outingId: z.string().uuid(),
  description: z.string().trim().min(2, "Enter a description").max(160),
  amount: z.string().trim().min(1, "Enter an amount"),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .default("INR"),
  category: z.enum(["transport", "food", "stay", "gear", "permits", "activities", "other"]),
  splitMethod: z.enum(["equal", "custom", "percentage"]),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date"),
  notes: z
    .string()
    .trim()
    .max(400)
    .transform((v) => (v === "" ? null : v)),
  clientRequestId: z.string().max(80).optional(),
});

export const recordSettlementSchema = z.object({
  outingId: z.string().uuid(),
  fromUserId: z.string().uuid(),
  toUserId: z.string().uuid(),
  amountMinor: z.number().int().positive(),
  currencyCode: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default("INR"),
  idempotencyKey: z.string().min(8).max(100),
  notes: z.string().trim().max(240).optional(),
});

export const createMyExpenseSchema = z.object({
  outingId: z.string().uuid(),
  description: z
    .string()
    .trim()
    .min(2, "What was this expense for?")
    .max(160, "Keep the description under 160 characters."),
  amount: z.string().trim().min(1, "Enter an amount"),
  clientRequestId: z.string().max(80).optional(),
});

export const updateMyExpenseSchema = z.object({
  outingId: z.string().uuid(),
  expenseId: z.string().uuid(),
  description: z
    .string()
    .trim()
    .min(2, "What was this expense for?")
    .max(160, "Keep the description under 160 characters."),
  amount: z.string().trim().min(1, "Enter an amount"),
});
