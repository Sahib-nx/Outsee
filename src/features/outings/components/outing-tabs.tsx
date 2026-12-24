"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Backpack,
  CheckSquare,
  ClipboardList,
  CloudSun,
  Loader2,
  MapPin,
  MessageSquare,
  Users,
  Utensils,
  Wallet,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { OutingTabId } from "@/features/outings/tabs";
import { cn } from "@/lib/utils";

export const OUTING_TAB_DEFS = [
  { id: "overview", label: "Overview", icon: Users },
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "map", label: "Map & Travel", icon: MapPin },
  { id: "weather", label: "Weather & Prep", icon: CloudSun },
  { id: "checklists", label: "Checklists", icon: CheckSquare },
  { id: "equipment", label: "Equipment", icon: Backpack },
  { id: "food", label: "Food", icon: Utensils },
  { id: "tasks", label: "Tasks", icon: ClipboardList },
  { id: "expenses", label: "Expenses", icon: Wallet },
] as const satisfies readonly { id: OutingTabId; label: string; icon: React.ComponentType }[];

export function OutingTabsShell({
  outingId,
  activeTab,
  children,
}: {
  outingId: string;
  activeTab: OutingTabId;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [pendingTab, setPendingTab] = React.useState<OutingTabId | null>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);

  const displayTab = isPending && pendingTab ? pendingTab : activeTab;

  // When switching directly to Chat, scroll it cleanly into view on mobile/desktop.
  React.useEffect(() => {
    if (activeTab === "chat" && contentRef.current) {
      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      contentRef.current.scrollIntoView({
        block: "nearest",
        behavior: prefersReduced ? "auto" : "smooth",
      });
    }
  }, [activeTab]);

  const handleSelectTab = (tabId: OutingTabId) => {
    if (tabId === activeTab && !isPending) return;
    setPendingTab(tabId);
    const href =
      tabId === "overview" ? `/outings/${outingId}` : `/outings/${outingId}?tab=${tabId}`;
    startTransition(() => {
      router.push(href, { scroll: false });
    });
  };

  return (
    <div className="space-y-5">
      <nav
        aria-label="Outing planning sections"
        className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0"
      >
        {OUTING_TAB_DEFS.map(({ id, label, icon: Icon }) => {
          const selected = displayTab === id;
          const tabLoading = isPending && pendingTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectTab(id)}
              aria-current={selected ? "page" : undefined}
              aria-busy={tabLoading ? true : undefined}
              data-tab-state={tabLoading ? "loading" : selected ? "active" : "idle"}
              className={cn(
                "inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-100 active:scale-[0.98]",
                selected
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-muted hover:text-ink",
              )}
            >
              {tabLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Icon className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div
        ref={contentRef}
        id={activeTab === "chat" ? "outing-chat" : undefined}
        className="scroll-mt-16"
        aria-busy={isPending ? true : undefined}
      >
        {isPending ? (
          <div className="space-y-4" role="status" aria-label="Loading section">
            <span className="sr-only">Loading {pendingTab ?? "section"}…</span>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
              <Skeleton className="h-24 rounded-xl" />
            </div>
            <Skeleton className="h-56 w-full rounded-xl" />
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
