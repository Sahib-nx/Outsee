import { z } from "zod";

const optionalUuid = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || z.string().uuid().safeParse(v).success, {
    message: "Select a valid member",
  });

const optionalDate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), {
    message: "Enter a valid date",
  });

export const createChecklistSchema = z.object({
  outingId: z.string().uuid(),
  title: z.string().trim().min(2, "Enter a checklist title").max(100),
  description: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === "" ? null : v)),
  useTemplate: z.enum(["none", "trekking", "picnic", "camping", "road_trip", "cycling", "other"]),
});

export const createChecklistItemSchema = z.object({
  checklistId: z.string().uuid(),
  outingId: z.string().uuid(),
  label: z.string().trim().min(1, "Enter an item name").max(140),
  category: z.enum(["essentials", "clothing", "safety", "food", "documents", "misc"]),
  clientRequestId: z.string().max(80).optional(),
});

export const createEquipmentSchema = z.object({
  outingId: z.string().uuid(),
  name: z.string().trim().min(1, "Enter equipment name").max(120),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
  unit: z
    .string()
    .trim()
    .max(24)
    .transform((v) => (v === "" ? null : v)),
  scope: z.enum(["shared", "personal"]).default("shared"),
  isEssential: z.boolean().default(false),
  assignedTo: optionalUuid,
  notes: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === "" ? null : v)),
});

export const createFoodItemSchema = z.object({
  outingId: z.string().uuid(),
  name: z.string().trim().min(1, "Enter a food or supply item").max(120),
  category: z.enum(["breakfast", "lunch", "dinner", "snacks", "drinks", "supplies", "other"]),
  quantityLabel: z
    .string()
    .trim()
    .max(60)
    .transform((v) => (v === "" ? null : v)),
  dietaryNotes: z
    .string()
    .trim()
    .max(200)
    .transform((v) => (v === "" ? null : v)),
  assignedTo: optionalUuid,
});

export const createTaskSchema = z.object({
  outingId: z.string().uuid(),
  title: z.string().trim().min(2, "Enter a task title").max(140),
  description: z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === "" ? null : v)),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  dueDate: optionalDate,
  assigneeIds: z.array(z.string().uuid()).max(50, "Assign at most 50 members").default([]),
});
