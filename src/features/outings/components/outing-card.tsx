import Link from "next/link";
import { Calendar, ChevronRight, MapPin } from "lucide-react";
import { Card } from "@/components/ui/card";
import { ActivityBadge, OutingStatusBadge } from "@/features/outings/components/activity-badge";
import type { OutingListItem } from "@/features/outings/queries";
import { formatDateRange } from "@/lib/utils";

export function OutingCard({
  outing,
  showGroup = true,
}: {
  outing: OutingListItem;
  showGroup?: boolean;
}) {
  return (
    <Link
      href={`/outings/${outing.id}`}
      prefetch
      className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <Card className="p-4 transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-elevated">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <ActivityBadge activityType={outing.activityType} />
              <OutingStatusBadge status={outing.status} />
            </div>

            <div>
              <h3 className="truncate text-base font-semibold text-ink group-hover:text-accent">
                {outing.title}
              </h3>
              {showGroup ? (
                <p className="text-xs font-medium text-ink-muted">{outing.groupName}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                {formatDateRange(outing.proposedDate, outing.endDate)}
              </span>
              {outing.destinationName ? (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                  <span className="truncate max-w-[200px]">{outing.destinationName}</span>
                </span>
              ) : null}
            </div>
          </div>

          <ChevronRight
            className="mt-1 h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent"
            aria-hidden="true"
          />
        </div>
      </Card>
    </Link>
  );
}
