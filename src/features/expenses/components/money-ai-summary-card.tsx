"use client";

import * as React from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import {
  retryOutingMoneySummaryAction,
  setGroupMoneySummaryEnabledAction,
} from "@/features/expenses/actions";
import {
  isMoneySummaryPendingStuck,
  type OutingMoneySummaryView,
} from "@/features/expenses/money-summary";

interface MoneyAiSummaryCardProps {
  outingId: string;
  groupId?: string;
  isOwner: boolean;
  enabled: boolean;
  summary: OutingMoneySummaryView | null;
  hasExpenses: boolean;
  onUpdated: () => void;
}

export function MoneyAiSummaryCard({
  outingId,
  groupId,
  isOwner,
  enabled,
  summary,
  hasExpenses,
  onUpdated,
}: MoneyAiSummaryCardProps) {
  const [toggling, setToggling] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  const [renderNow] = React.useState(() => Date.now());

  const showReady = Boolean(summary?.matchesCurrent && summary.summary);
  const isStuckPending =
    enabled &&
    summary?.status === "pending" &&
    isMoneySummaryPendingStuck(summary.claimedAt, renderNow);
  const isFailed = enabled && summary?.status === "failed";

  // Non-owners see nothing unless a current matching summary is ready
  if (!isOwner && !showReady) return null;

  const handleToggle = async () => {
    if (!groupId || toggling) return;
    setToggling(true);
    const res = await setGroupMoneySummaryEnabledAction(groupId, outingId, !enabled);
    setToggling(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(res.message ?? "Updated.");
    onUpdated();
  };

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    const res = await retryOutingMoneySummaryAction(outingId);
    setRetrying(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(res.message ?? "Summary updated.");
    onUpdated();
  };

  return (
    <Card className="p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          <span>AI summary</span>
          {showReady && summary?.provider ? (
            <Badge variant="outline" className="text-[10px] font-normal capitalize">
              {summary.provider}
            </Badge>
          ) : null}
        </div>

        {isOwner && groupId ? (
          <div className="flex items-center gap-1.5">
            {hasExpenses && (isFailed || isStuckPending) ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={retrying}
                onClick={() => void handleRetry()}
              >
                {retrying ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                )}
                Retry
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={enabled ? "outline" : "ghost"}
              className="h-7 px-2 text-xs"
              disabled={toggling}
              onClick={() => void handleToggle()}
            >
              {toggling ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : null}
              {enabled ? "Summary: On" : "Turn on"}
            </Button>
          </div>
        ) : null}
      </div>

      {showReady && summary?.summary ? (
        <p className="mt-2 text-xs leading-relaxed text-ink-muted">{summary.summary}</p>
      ) : enabled && summary?.status === "pending" && !isStuckPending ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-muted">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Updating summary in the background…
        </p>
      ) : enabled && isStuckPending ? (
        <p className="mt-1.5 text-xs text-ink-muted">
          Summary is taking longer than expected. Money totals above are up to date.
        </p>
      ) : enabled && isFailed ? (
        <p className="mt-1.5 text-xs text-ink-muted">
          Summary unavailable right now. Money calculations are unaffected.
        </p>
      ) : isOwner && !enabled ? (
        <p className="mt-1 text-[11px] text-ink-muted">
          Off by default. When enabled, uses only your saved AI key to narrate calculated totals.
        </p>
      ) : null}
    </Card>
  );
}
