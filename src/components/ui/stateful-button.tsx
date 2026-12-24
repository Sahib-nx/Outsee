"use client";

import * as React from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

export type ButtonActionState = "idle" | "pending" | "success" | "error";

export interface StatefulButtonProps extends Omit<ButtonProps, "children"> {
  state?: ButtonActionState;
  /** Persistent saved state hydrated from server data (e.g. already saved/joined/enabled). */
  isSaved?: boolean;
  idleLabel: React.ReactNode;
  pendingLabel?: React.ReactNode;
  successLabel?: React.ReactNode;
  savedLabel?: React.ReactNode;
  errorLabel?: React.ReactNode;
  idleIcon?: React.ReactNode;
}

/**
 * Reusable stateful action button reflecting real server state:
 * Save → Saving… → Saved ✓ (and stays Saved ✓ across refreshes when `isSaved` is true).
 */
export function StatefulButton({
  state = "idle",
  isSaved = false,
  idleLabel,
  pendingLabel = "Saving…",
  successLabel = "Saved",
  savedLabel = "Saved",
  errorLabel = "Retry",
  idleIcon,
  disabled,
  variant,
  ...props
}: StatefulButtonProps) {
  const effectiveState: ButtonActionState | "saved" = state === "idle" && isSaved ? "saved" : state;

  const effectiveVariant =
    variant ??
    (effectiveState === "saved" || effectiveState === "success" ? "secondary" : "primary");

  return (
    <Button
      {...props}
      variant={effectiveVariant}
      disabled={disabled || state === "pending"}
      aria-busy={state === "pending" ? true : undefined}
      data-action-state={effectiveState}
    >
      {effectiveState === "pending" ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {pendingLabel}
        </>
      ) : effectiveState === "success" ? (
        <>
          <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {successLabel}
        </>
      ) : effectiveState === "saved" ? (
        <>
          <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {savedLabel}
        </>
      ) : effectiveState === "error" ? (
        <>
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {errorLabel}
        </>
      ) : (
        <>
          {idleIcon}
          {idleLabel}
        </>
      )}
    </Button>
  );
}
