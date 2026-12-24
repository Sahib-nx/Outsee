"use client";

import * as React from "react";
import { X } from "lucide-react";

export const GROUP_EMOJI_OPTIONS = [
  "🥾",
  "🏕️",
  "⛰️",
  "🚗",
  "🚴",
  "🧺",
  "🌲",
  "🔥",
  "🧭",
  "🌅",
  "🌊",
  "🎒",
  "📸",
  "☕",
  "🎉",
  "🗺️",
] as const;

export const CHAT_EMOJI_GROUPS: { label: string; emojis: string[] }[] = [
  {
    label: "Outdoors",
    emojis: ["🥾", "🏕️", "⛰️", "🌲", "🔥", "🧭", "🌅", "🌊", "🎒", "🚗", "🚴", "🗺️"],
  },
  {
    label: "Reactions",
    emojis: ["👍", "❤️", "😂", "😄", "🙌", "🔥", "🎉", "👏", "😮", "🙏", "😎", "🤩"],
  },
  {
    label: "Food & Prep",
    emojis: ["☕", "🥪", "🍎", "💧", "🍫", "🔦", "🧰", "📋", "💰", "⏰", "📍", "✅"],
  },
];

export function GroupEmojiField({
  value,
  onChange,
  inputName = "emoji",
}: {
  value: string;
  onChange: (next: string) => void;
  inputName?: string;
}) {
  return (
    <div className="space-y-2">
      <input type="hidden" name={inputName} value={value} />
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Group emoji">
        {GROUP_EMOJI_OPTIONS.map((em) => {
          const selected = value === em;
          return (
            <button
              key={em}
              type="button"
              aria-label={`Select emoji ${em}`}
              aria-pressed={selected}
              onClick={() => onChange(selected ? "" : em)}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border text-lg transition-[border-color,background-color,transform] duration-100 active:scale-95 ${
                selected
                  ? "border-accent bg-accent-soft ring-2 ring-accent/30"
                  : "border-border bg-surface hover:bg-surface-muted"
              }`}
            >
              {em}
            </button>
          );
        })}
        {value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Lightweight, accessible emoji picker for chat composer (lazy-loaded via next/dynamic).
 */
export function EmojiPicker({
  onSelect,
  onClose,
}: {
  onSelect: (emoji: string) => void;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label="Emoji picker"
      className="w-full max-w-xs space-y-2.5 rounded-xl border border-border bg-surface p-3 shadow-elevated"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-ink">Insert emoji</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close emoji picker"
          className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {CHAT_EMOJI_GROUPS.map((group) => (
        <div key={group.label} className="space-y-1">
          <p className="text-[11px] font-medium text-ink-muted">{group.label}</p>
          <div className="grid grid-cols-6 gap-1">
            {group.emojis.map((em) => (
              <button
                key={`${group.label}-${em}`}
                type="button"
                aria-label={`Insert ${em}`}
                onClick={() => onSelect(em)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-lg transition-transform duration-100 hover:bg-surface-muted active:scale-95"
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
