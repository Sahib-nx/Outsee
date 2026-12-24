export const NEAR_BOTTOM_THRESHOLD_PX = 160;

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

export function isNearBottom(
  metrics: ScrollMetrics,
  thresholdPx = NEAR_BOTTOM_THRESHOLD_PX,
): boolean {
  const distanceFromBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return distanceFromBottom <= thresholdPx;
}

export function computePreservedScrollTop(
  prevScrollHeight: number,
  prevScrollTop: number,
  nextScrollHeight: number,
): number {
  const delta = nextScrollHeight - prevScrollHeight;
  return Math.max(0, prevScrollTop + delta);
}

export interface ReconcilableMessage {
  id: string;
  clientRequestId?: string | null;
  createdAt: string;
  deliveryStatus?: "sending" | "uploading" | "sent" | "failed";
  attachments: unknown[];
}

/**
 * Reconcile an optimistic message (`tempId`) with the persisted server message.
 * Removes any duplicate row that may have arrived earlier via Supabase Realtime.
 */
export function reconcileOptimisticMessage<T extends ReconcilableMessage>(
  messages: T[],
  tempId: string,
  persisted: T,
): T[] {
  const withoutDuplicate = messages.filter((m) => m.id !== persisted.id || m.id === tempId);
  const foundOptimistic = withoutDuplicate.some((m) => m.id === tempId);

  if (!foundOptimistic) {
    // Already reconciled (e.g., by Realtime carrying client_request_id); update metadata/attachments
    const exists = messages.some((m) => m.id === persisted.id);
    if (exists) {
      return messages.map((m) => (m.id === persisted.id ? { ...m, ...persisted } : m));
    }
    return [...messages, persisted];
  }

  return withoutDuplicate.map((m) => (m.id === tempId ? persisted : m));
}

/**
 * Deduplicate incoming Supabase Realtime INSERT events against existing persisted
 * and optimistic messages (matching either DB `id` or `clientRequestId`).
 */
export function mergeIncomingRealtimeMessage<T extends ReconcilableMessage>(
  messages: T[],
  incoming: T,
): { messages: T[]; isDuplicate: boolean } {
  if (messages.some((m) => m.id === incoming.id)) {
    return { messages, isDuplicate: true };
  }

  const reqId = incoming.clientRequestId;
  if (reqId) {
    const optIdx = messages.findIndex(
      (m) => m.id === reqId || (m.clientRequestId && m.clientRequestId === reqId),
    );
    if (optIdx >= 0) {
      const existing = messages[optIdx]!;
      const merged: T = {
        ...existing,
        ...incoming,
        id: incoming.id,
        // Preserve optimistic attachment preview (e.g. local voice blob) if Realtime raced ahead
        attachments: incoming.attachments.length > 0 ? incoming.attachments : existing.attachments,
        // Keep sending/uploading status until the upload action returns with signed URL
        deliveryStatus: existing.deliveryStatus ?? "sent",
      };
      const next = [...messages];
      next[optIdx] = merged;
      return { messages: next, isDuplicate: true };
    }
  }

  return { messages: [...messages, incoming], isDuplicate: false };
}

/**
 * Prepend older paginated messages without introducing duplicate IDs.
 */
export function prependOlderMessages<T extends { id: string }>(current: T[], older: T[]): T[] {
  const existingIds = new Set(current.map((m) => m.id));
  const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
  if (uniqueOlder.length === 0) return current;
  return [...uniqueOlder, ...current];
}
