"use client";

import * as React from "react";
import { Loader2, Trash2 } from "lucide-react";

const HOLD_DURATION_MS = 1200;

interface HoldToDeleteButtonProps {
  label?: string;
  deleting?: boolean;
  onConfirmDelete: () => void | Promise<void>;
  holdDurationMs?: number;
}

/**
 * Compact deliberate hold-to-delete control (~1.2s hold).
 * A translucent light-red liquid fill progresses across the button as the user holds.
 * Releasing early, moving pointer outside, or pointercancel resets without deleting.
 * Supports touchscreen, mouse, and keyboard (hold Space/Enter).
 */
export function HoldToDeleteButton({
  label = "Hold to delete",
  deleting = false,
  onConfirmDelete,
  holdDurationMs = HOLD_DURATION_MS,
}: HoldToDeleteButtonProps) {
  const [holding, setHolding] = React.useState(false);
  const [triggered, setTriggered] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedRef = React.useRef(false);

  const cancelHold = React.useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const startHold = () => {
    if (deleting || triggered || timerRef.current) return;
    completedRef.current = false;
    setHolding(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      completedRef.current = true;
      setHolding(false);
      setTriggered(true);
      Promise.resolve(onConfirmDelete()).finally(() => {
        setTriggered(false);
      });
    }, holdDurationMs);
  };

  const isBusy = deleting || triggered;

  return (
    <button
      type="button"
      disabled={isBusy}
      aria-label={
        isBusy
          ? "Deleting message"
          : `${label} (hold for ${(holdDurationMs / 1000).toFixed(1)} seconds)`
      }
      aria-busy={isBusy ? true : undefined}
      title={isBusy ? "Deleting…" : "Hold to delete"}
      data-hold-state={isBusy ? "deleting" : holding ? "holding" : "idle"}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore synthetic or already-released pointer IDs in some browsers/tests
        }
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          cancelHold();
        }
      }}
      onBlur={cancelHold}
      className="relative inline-flex h-7 select-none items-center gap-1 overflow-hidden rounded-md border border-border bg-surface px-2 text-[11px] font-medium text-ink-muted touch-none transition-colors hover:border-destructive/40 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
    >
      {/* Translucent liquid red fill bar */}
      <span
        aria-hidden="true"
        data-hold-fill="true"
        className="pointer-events-none absolute inset-y-0 left-0 bg-destructive/25"
        style={{
          width: holding ? "100%" : isBusy ? "100%" : "0%",
          transitionProperty: "width",
          transitionTimingFunction: "linear",
          transitionDuration: holding ? `${holdDurationMs}ms` : "150ms",
        }}
      />
      <span className="relative z-10 inline-flex items-center gap-1">
        {isBusy ? (
          <>
            <Loader2 className="h-3 w-3 animate-spin text-destructive" aria-hidden="true" />
            <span>Deleting…</span>
          </>
        ) : (
          <>
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{holding ? "Hold…" : "Delete"}</span>
          </>
        )}
      </span>
    </button>
  );
}
