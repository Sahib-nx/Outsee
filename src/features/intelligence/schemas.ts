import { z } from "zod";

const strictCoordValue = (min: number, max: number, label: string) =>
  z.preprocess(
    (val) => {
      if (val === null || val === undefined) return Number.NaN;
      if (typeof val === "string" && val.trim() === "") return Number.NaN;
      return val;
    },
    z.coerce
      .number()
      .finite(`${label} must be a valid number`)
      .min(min, `${label} must be between ${min} and ${max}`)
      .max(max, `${label} must be between ${min} and ${max}`),
  );

export const coordinateSchema = z.object({
  latitude: strictCoordValue(-90, 90, "Latitude"),
  longitude: strictCoordValue(-180, 180, "Longitude"),
});

export const outingStopTypeSchema = z.enum([
  "meeting_point",
  "trailhead",
  "campsite",
  "viewpoint",
  "fuel",
  "food",
  "destination",
  "other",
]);

export const createOutingStopSchema = z.object({
  outingId: z.string().uuid(),
  label: z.string().trim().min(1, "Enter a stop label").max(120),
  stopType: outingStopTypeSchema.default("meeting_point"),
  address: z
    .string()
    .trim()
    .max(240)
    .optional()
    .transform((v) => (v ? v : null)),
  latitude: strictCoordValue(-90, 90, "Latitude"),
  longitude: strictCoordValue(-180, 180, "Longitude"),
  notes: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v ? v : null)),
});

export const updateOutingStopSchema = z.object({
  stopId: z.string().uuid("Invalid stop ID"),
  outingId: z.string().uuid("Invalid outing ID"),
  label: z.string().trim().min(1, "Enter a stop label").max(120),
  stopType: outingStopTypeSchema,
  address: z
    .string()
    .trim()
    .max(240)
    .optional()
    .transform((v) => (v ? v : null)),
  latitude: strictCoordValue(-90, 90, "Latitude"),
  longitude: strictCoordValue(-180, 180, "Longitude"),
  notes: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v ? v : null)),
  sortOrder: z.coerce
    .number()
    .int("Sort order must be a whole number")
    .min(0, "Sort order must be 0 or greater")
    .max(1000, "Sort order must be 1000 or less")
    .optional(),
});

export const saveDestinationCoordsSchema = z.object({
  outingId: z.string().uuid(),
  destinationName: z.string().trim().min(1).max(160),
  latitude: strictCoordValue(-90, 90, "Latitude"),
  longitude: strictCoordValue(-180, 180, "Longitude"),
});

export const travelModeSchema = z.enum(["driving", "walking", "cycling"]);

export const routeQuerySchema = z.object({
  mode: travelModeSchema.default("driving"),
  waypoints: z
    .array(coordinateSchema)
    .min(2, "Provide at least 2 points to calculate a route")
    .max(10, "Maximum 10 stops per route"),
});

export const geocodeQuerySchema = z.object({
  q: z.string().trim().min(2, "Enter at least 2 characters").max(120),
});

export const approveInsightSchema = z.object({
  outingId: z.string().uuid(),
  targetType: z.enum(["checklist_item", "equipment_item"]),
  title: z.string().trim().min(2).max(140),
  category: z.enum(["essentials", "clothing", "safety", "food", "documents", "misc"]).optional(),
  insightKey: z.string().trim().min(1).max(80),
});

export const STOP_TYPE_LABELS: Record<z.infer<typeof outingStopTypeSchema>, string> = {
  meeting_point: "Meeting point",
  trailhead: "Trailhead",
  campsite: "Campsite",
  viewpoint: "Viewpoint",
  fuel: "Fuel stop",
  food: "Food stop",
  destination: "Destination",
  other: "Other stop",
};
