"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/client";

const OUTING_MONEY_TABLES = [
  "outing_expenses",
  "outing_expense_payers",
  "outing_expense_shares",
  "outing_settlements",
  "outing_expense_splits",
  "outing_money_summaries",
] as const;

/**
 * Keep an outing's Money data live via Supabase Realtime.
 *
 * INSERT/UPDATE events can be filtered by outing_id. DELETE events cannot, so
 * they are subscribed without a filter and trigger a refetch of this outing's
 * Money section. Group membership changes are handled the same way so a member
 * leaving (DELETE has no filterable row payload) marks split results outdated.
 */
export function useMoneyRealtime({
  outingId,
  groupId,
  onChange,
}: {
  outingId: string;
  groupId?: string;
  onChange: () => void;
}): void {
  const onChangeRef = React.useRef(onChange);

  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  React.useEffect(() => {
    let active = true;
    let supabase: ReturnType<typeof createClient>;
    try {
      supabase = createClient();
    } catch {
      return;
    }

    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefetch = () => {
      if (!active) return;
      if (refetchTimer) clearTimeout(refetchTimer);
      refetchTimer = setTimeout(() => {
        refetchTimer = null;
        if (active) onChangeRef.current();
      }, 150);
    };

    let channel = supabase.channel(`money:${outingId}`);

    for (const table of OUTING_MONEY_TABLES) {
      channel = channel
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table,
            filter: `outing_id=eq.${outingId}`,
          },
          scheduleRefetch,
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table,
            filter: `outing_id=eq.${outingId}`,
          },
          scheduleRefetch,
        )
        .on(
          "postgres_changes",
          {
            // DELETE old-row payloads cannot be filtered reliably by outing_id.
            event: "DELETE",
            schema: "public",
            table,
          },
          scheduleRefetch,
        );
    }

    if (groupId) {
      channel = channel
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "group_members",
            filter: `group_id=eq.${groupId}`,
          },
          scheduleRefetch,
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "group_members",
            filter: `group_id=eq.${groupId}`,
          },
          scheduleRefetch,
        );
    } else {
      channel = channel
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "group_members" },
          scheduleRefetch,
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "group_members" },
          scheduleRefetch,
        );
    }

    channel = channel.on(
      "postgres_changes",
      {
        // A member leaving is a DELETE; subscribe unfiltered and refetch.
        event: "DELETE",
        schema: "public",
        table: "group_members",
      },
      scheduleRefetch,
    );

    channel.subscribe();

    return () => {
      active = false;
      if (refetchTimer) clearTimeout(refetchTimer);
      void supabase.removeChannel(channel);
    };
  }, [outingId, groupId]);
}
