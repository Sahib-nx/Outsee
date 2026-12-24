import { z } from "zod";

const optionalDate = z
  .string()
  .trim()
  .refine((val) => val === "" || /^\d{4}-\d{2}-\d{2}$/.test(val), {
    message: "Enter a valid date (YYYY-MM-DD)",
  })
  .transform((val) => (val === "" ? null : val));

const outingBaseSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Outing name must be at least 2 characters")
    .max(120, "Outing name must be 120 characters or fewer"),
  description: z
    .string()
    .trim()
    .max(2000, "Description must be 2000 characters or fewer")
    .transform((val) => (val === "" ? null : val)),
  activityType: z.enum(["trekking", "picnic", "camping", "road_trip", "cycling", "other"]),
  proposedDate: optionalDate,
  endDate: optionalDate,
  destinationName: z
    .string()
    .trim()
    .max(160, "Destination must be 160 characters or fewer")
    .transform((val) => (val === "" ? null : val)),
});

export const createOutingSchema = outingBaseSchema
  .extend({
    groupId: z.string().uuid("Select a valid group"),
  })
  .refine((data) => !data.endDate || !data.proposedDate || data.endDate >= data.proposedDate, {
    path: ["endDate"],
    message: "End date cannot be earlier than the start date",
  });

export const updateOutingSchema = outingBaseSchema
  .extend({
    outingId: z.string().uuid("Invalid outing ID"),
  })
  .refine((data) => !data.endDate || !data.proposedDate || data.endDate >= data.proposedDate, {
    path: ["endDate"],
    message: "End date cannot be earlier than the start date",
  });

export const changeOutingStatusSchema = z.object({
  outingId: z.string().uuid("Invalid outing ID"),
  status: z.enum(["planned", "confirmed", "completed", "cancelled", "archived"]),
});

export type CreateOutingInput = z.infer<typeof createOutingSchema>;
export type UpdateOutingInput = z.infer<typeof updateOutingSchema>;
