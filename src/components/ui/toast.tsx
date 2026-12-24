"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";

export type ToastVariant = "success" | "error" | "loading" | "info";

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  persistent?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

type Listener = (items: ToastItem[]) => void;

const MAX_TOASTS = 4;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let items: ToastItem[] = [];
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener(items);
}

function clearTimer(id: string) {
  const existing = timers.get(id);
  if (existing) {
    clearTimeout(existing);
    timers.delete(id);
  }
}

function scheduleAutoDismiss(item: ToastItem, durationMs?: number) {
  clearTimer(item.id);
  if (item.persistent || item.variant === "loading") return;
  const delay = durationMs ?? (item.variant === "error" ? 6500 : 3500);
  timers.set(
    item.id,
    setTimeout(() => dismissToast(item.id), delay),
  );
}

export function showToast(
  message: string,
  opts?: {
    id?: string;
    variant?: ToastVariant;
    persistent?: boolean;
    durationMs?: number;
    actionLabel?: string;
    onAction?: () => void;
  },
): string {
  const id = opts?.id ?? `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const next: ToastItem = {
    id,
    variant: opts?.variant ?? "info",
    message,
    persistent: opts?.persistent,
    actionLabel: opts?.actionLabel,
    onAction: opts?.onAction,
  };

  const existingIdx = items.findIndex((t) => t.id === id);
  if (existingIdx >= 0) {
    items = items.map((t, idx) => (idx === existingIdx ? next : t));
  } else {
    // Avoid identical duplicate active messages
    const dup = items.find((t) => t.message === message && t.variant === next.variant);
    if (dup) {
      scheduleAutoDismiss(dup, opts?.durationMs);
      return dup.id;
    }
    items = [...items, next].slice(-MAX_TOASTS);
  }

  emit();
  scheduleAutoDismiss(next, opts?.durationMs);
  return id;
}

export function dismissToast(id: string) {
  clearTimer(id);
  const next = items.filter((t) => t.id !== id);
  if (next.length !== items.length) {
    items = next;
    emit();
  }
}

export const toast = {
  success: (message: string, opts?: { id?: string; durationMs?: number }) =>
    showToast(message, { ...opts, variant: "success" }),
  error: (
    message: string,
    opts?: { id?: string; persistent?: boolean; actionLabel?: string; onAction?: () => void },
  ) => showToast(message, { ...opts, variant: "error" }),
  info: (message: string, opts?: { id?: string; durationMs?: number }) =>
    showToast(message, { ...opts, variant: "info" }),
  loading: (message: string, opts?: { id?: string }) =>
    showToast(message, { ...opts, variant: "loading", persistent: true }),
  dismiss: dismissToast,
  async promise<T>(
    promise: Promise<T>,
    messages: {
      loading: string;
      success: string | ((val: T) => string);
      error: string | ((err: unknown) => string);
    },
    id?: string,
  ): Promise<T> {
    const toastId = toast.loading(messages.loading, { id });
    try {
      const result = await promise;
      const msg =
        typeof messages.success === "function" ? messages.success(result) : messages.success;
      toast.success(msg, { id: toastId });
      return result;
    } catch (err) {
      const msg = typeof messages.error === "function" ? messages.error(err) : messages.error;
      toast.error(msg, { id: toastId });
      throw err;
    }
  },
};

export function _resetToastsForTests() {
  for (const id of timers.keys()) clearTimer(id);
  items = [];
  emit();
}

const EMPTY_TOASTS: ToastItem[] = [];

function subscribeToasts(listener: () => void) {
  listeners.add(listener as Listener);
  return () => {
    listeners.delete(listener as Listener);
  };
}

function getToastSnapshot(): ToastItem[] {
  return items;
}

function getServerToastSnapshot(): ToastItem[] {
  return EMPTY_TOASTS;
}

export function Toaster() {
  const list = React.useSyncExternalStore(
    subscribeToasts,
    getToastSnapshot,
    getServerToastSnapshot,
  );

  if (list.length === 0) return null;

  return (
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:inset-x-auto md:bottom-5 md:right-5 md:items-end"
    >
      {list.map((t) => {
        const isError = t.variant === "error";
        const Icon =
          t.variant === "success"
            ? CheckCircle2
            : t.variant === "error"
              ? AlertCircle
              : t.variant === "loading"
                ? Loader2
                : Info;

        return (
          <div
            key={t.id}
            role={isError ? "alert" : "status"}
            aria-live={isError ? "assertive" : "polite"}
            className={`pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-elevated transition-[opacity,transform] duration-150 ${
              t.variant === "success"
                ? "border-accent/30 bg-surface text-ink"
                : t.variant === "error"
                  ? "border-destructive/35 bg-surface text-destructive"
                  : "border-border bg-surface text-ink"
            }`}
          >
            <Icon
              className={`h-4 w-4 shrink-0 ${
                t.variant === "loading"
                  ? "animate-spin text-accent"
                  : t.variant === "success"
                    ? "text-accent"
                    : t.variant === "error"
                      ? "text-destructive"
                      : "text-ink-muted"
              }`}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 break-words text-xs font-medium">{t.message}</span>
            {t.actionLabel && t.onAction ? (
              <button
                type="button"
                onClick={() => {
                  t.onAction?.();
                  dismissToast(t.id);
                }}
                className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-accent hover:bg-accent-soft"
              >
                {t.actionLabel}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
