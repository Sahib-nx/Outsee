import { Bike, Car, Compass, Mountain, Tent, Trees } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ACTIVITY_LABEL_MAP, STATUS_META } from "@/features/outings/constants";
import type { OutingActivityType, OutingStatus } from "@/types/database";

const ACTIVITY_ICONS: Record<OutingActivityType, typeof Mountain> = {
  trekking: Mountain,
  picnic: Trees,
  camping: Tent,
  road_trip: Car,
  cycling: Bike,
  other: Compass,
};

export function ActivityBadge({ activityType }: { activityType: OutingActivityType }) {
  const Icon = ACTIVITY_ICONS[activityType] ?? Compass;
  return (
    <Badge variant="accent">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {ACTIVITY_LABEL_MAP[activityType]}
    </Badge>
  );
}

export function OutingStatusBadge({ status }: { status: OutingStatus }) {
  const meta = STATUS_META[status];
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}
