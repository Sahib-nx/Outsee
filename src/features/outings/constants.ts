import type { OutingActivityType, OutingStatus } from "@/types/database";

export const ACTIVITY_TYPES: {
  value: OutingActivityType;
  label: string;
  description: string;
}[] = [
  { value: "trekking", label: "Trekking", description: "Hikes, trails & summit days" },
  { value: "picnic", label: "Picnic", description: "Parks, lakesides & relaxed hangs" },
  { value: "camping", label: "Camping", description: "Tents, campfires & stargazing" },
  { value: "road_trip", label: "Road trip", description: "Scenic drives & weekend escapes" },
  { value: "cycling", label: "Cycling", description: "Group rides & bike paths" },
  { value: "other", label: "Other", description: "Anything outdoors or together" },
];

export const ACTIVITY_LABEL_MAP: Record<OutingActivityType, string> = {
  trekking: "Trekking",
  picnic: "Picnic",
  camping: "Camping",
  road_trip: "Road trip",
  cycling: "Cycling",
  other: "Other",
};

export const STATUS_META: Record<
  OutingStatus,
  { label: string; variant: "accent" | "default" | "warm" | "destructive" | "outline" }
> = {
  planned: { label: "Planned", variant: "outline" },
  confirmed: { label: "Confirmed", variant: "accent" },
  completed: { label: "Completed", variant: "default" },
  cancelled: { label: "Cancelled", variant: "destructive" },
  archived: { label: "Archived", variant: "default" },
};
