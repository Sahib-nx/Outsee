import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { formatMinorCurrency, type SuggestedSettlement } from "@/features/expenses/calculations";
import { cn } from "@/lib/utils";

export const SPLIT_OUTDATED_MESSAGE =
  "Total or members changed. Ask the group owner to split again before settling.";

export function settlementKey(settlement: SuggestedSettlement): string {
  return `${settlement.fromUserId}-${settlement.toUserId}-${settlement.amountMinor}`;
}

/**
 * Keep the server's deterministic transfer order, but lift every transfer
 * involving the current member to the top so their own result is first.
 */
export function prioritizeSettlementsForUser(
  settlements: SuggestedSettlement[],
  currentUserId: string,
): { settlement: SuggestedSettlement; isMine: boolean }[] {
  return settlements
    .map((settlement, index) => ({
      settlement,
      isMine: settlement.fromUserId === currentUserId || settlement.toUserId === currentUserId,
      index,
    }))
    .sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.index - b.index)
    .map(({ settlement, isMine }) => ({ settlement, isMine }));
}

export function WhoPaysWhomList({
  settlements,
  memberName,
  currentUserId,
  currencyCode,
  renderAction,
}: {
  settlements: SuggestedSettlement[];
  memberName: (userId: string) => string;
  currentUserId: string;
  currencyCode: string;
  renderAction?: (settlement: SuggestedSettlement, isMine: boolean) => React.ReactNode;
}) {
  const ordered = prioritizeSettlementsForUser(settlements, currentUserId);

  return (
    <ul className="space-y-2">
      {ordered.map(({ settlement, isMine }) => (
        <li
          key={settlementKey(settlement)}
          data-own={isMine ? "true" : undefined}
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5",
            isMine
              ? "border-accent/40 bg-accent-soft/50 ring-1 ring-accent/20"
              : "border-border bg-surface-muted/50",
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <p className="min-w-0 break-words text-sm text-ink">
              <span className="font-semibold">{memberName(settlement.fromUserId)}</span> pays{" "}
              <span className="font-semibold">{memberName(settlement.toUserId)}</span>{" "}
              <span className="font-semibold">
                {formatMinorCurrency(settlement.amountMinor, currencyCode)}
              </span>
            </p>
            {isMine ? <Badge variant="accent">You</Badge> : null}
          </div>
          {renderAction?.(settlement, isMine)}
        </li>
      ))}
    </ul>
  );
}
