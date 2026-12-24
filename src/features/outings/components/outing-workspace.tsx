"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  Backpack,
  Calendar,
  CheckSquare,
  ClipboardList,
  CloudSun,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  Users,
  Utensils,
  Wallet,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DeleteEntityMenu } from "@/features/deletion/components/delete-entity-menu";
import { formatMinorCurrency } from "@/features/expenses/calculations";
import { generatePreparationInsights } from "@/features/intelligence/insights";
import { ActivityBadge, OutingStatusBadge } from "@/features/outings/components/activity-badge";
import { OutingForm } from "@/features/outings/components/outing-form";
import {
  OutingRsvpControls,
  OutingStatusActions,
} from "@/features/outings/components/outing-status-actions";
import { OutingWorkspaceProvider } from "@/features/outings/components/outing-workspace-context";
import type { OutingDetail } from "@/features/outings/queries";
import {
  derivePlanningSummary,
  type OutingSectionCacheData,
} from "@/features/outings/section-types";
import type { OutingTabId } from "@/features/outings/tabs";
import { cn, formatDateRange } from "@/lib/utils";

const TabFallback = ({ label }: { label: string }) => (
  <div className="space-y-4" role="status" aria-label={`Loading ${label}`}>
    <span className="sr-only">Loading {label}…</span>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Skeleton className="h-24 rounded-xl" />
      <Skeleton className="h-24 rounded-xl" />
      <Skeleton className="h-24 rounded-xl" />
    </div>
    <Skeleton className="h-48 w-full rounded-xl" />
  </div>
);

// Code-split every interactive panel so initial Overview paint stays lightweight.
// Heavy dependencies (Leaflet inside MapTravelPanel, VoiceRecorder/EmojiPicker inside ChatRoom) stay lazy!
const LazyChatRoom = dynamic(
  () => import("@/features/chat/components/chat-room").then((m) => m.ChatRoom),
  { loading: () => <TabFallback label="chat" /> },
);
const LazyMapTravelPanel = dynamic(
  () => import("@/features/intelligence/components/map-travel-panel").then((m) => m.MapTravelPanel),
  { loading: () => <TabFallback label="map & travel" /> },
);
const LazyWeatherInsightsPanel = dynamic(
  () =>
    import("@/features/intelligence/components/weather-insights-panel").then(
      (m) => m.WeatherInsightsPanel,
    ),
  { loading: () => <TabFallback label="weather & prep" /> },
);
const LazyChecklistsPanel = dynamic(
  () => import("@/features/planning/components/checklists-panel").then((m) => m.ChecklistsPanel),
  { loading: () => <TabFallback label="checklists" /> },
);
const LazyEquipmentPanel = dynamic(
  () => import("@/features/planning/components/equipment-panel").then((m) => m.EquipmentPanel),
  { loading: () => <TabFallback label="equipment" /> },
);
const LazyFoodPanel = dynamic(
  () => import("@/features/planning/components/food-panel").then((m) => m.FoodPanel),
  { loading: () => <TabFallback label="food" /> },
);
const LazyTasksPanel = dynamic(
  () => import("@/features/planning/components/tasks-panel").then((m) => m.TasksPanel),
  { loading: () => <TabFallback label="tasks" /> },
);
const LazyExpensesPanel = dynamic(
  () => import("@/features/expenses/components/expenses-panel").then((m) => m.ExpensesPanel),
  { loading: () => <TabFallback label="expenses" /> },
);
const LazyMobileMoneyPanel = dynamic(
  () => import("@/features/expenses/components/mobile-money-panel").then((m) => m.MobileMoneyPanel),
  { loading: () => <TabFallback label="expenses" /> },
);

const OUTING_TAB_DEFS = [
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

const WEATHER_TTL_MS = 10 * 60 * 1000;

function useIsDesktop(): boolean {
  return React.useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
      const mq = window.matchMedia("(min-width: 768px)");
      mq.addEventListener("change", onStoreChange);
      return () => mq.removeEventListener("change", onStoreChange);
    },
    () => (typeof window !== "undefined" ? window.matchMedia("(min-width: 768px)").matches : true),
    () => true,
  );
}

function hasTabData(tab: OutingTabId, cache: OutingSectionCacheData): boolean {
  switch (tab) {
    case "overview":
      return cache.summary !== undefined;
    case "checklists":
      return cache.checklists !== undefined;
    case "equipment":
      return cache.equipment !== undefined && cache.members !== undefined;
    case "food":
      return cache.foodItems !== undefined && cache.members !== undefined;
    case "tasks":
      return cache.tasks !== undefined && cache.members !== undefined;
    case "expenses":
      return cache.expensesData !== undefined && cache.members !== undefined;
    case "map":
      return cache.stops !== undefined;
    case "weather":
      return (
        cache.checklists !== undefined &&
        cache.equipment !== undefined &&
        cache.dismissedKeys !== undefined
      );
    case "chat":
      return cache.chat !== undefined;
  }
}

export interface OutingWorkspaceProps {
  outing: OutingDetail;
  currentUserId: string;
  editable: boolean;
  admin: boolean;
  initialTab: OutingTabId;
  initialData: OutingSectionCacheData;
}

export function OutingWorkspace({
  outing,
  currentUserId,
  editable,
  admin,
  initialTab,
  initialData,
}: OutingWorkspaceProps) {
  const isDesktop = useIsDesktop();
  const [activeTab, setActiveTab] = React.useState<OutingTabId>(initialTab);
  const [visitedTabs, setVisitedTabs] = React.useState<Set<OutingTabId>>(
    () => new Set([initialTab]),
  );
  const [cache, setCache] = React.useState<OutingSectionCacheData>(initialData);
  const [loadingTabs, setLoadingTabs] = React.useState<Set<OutingTabId>>(() => new Set());
  const [bundleLoading, setBundleLoading] = React.useState(false);
  const [errors, setErrors] = React.useState<Partial<Record<OutingTabId | "bundle", string>>>({});
  const [weatherLoading, setWeatherLoading] = React.useState(false);

  const cacheRef = React.useRef<OutingSectionCacheData>(initialData);
  const inFlightRef = React.useRef<Map<string, Promise<OutingSectionCacheData | null>>>(new Map());
  const bundleLoadedRef = React.useRef(false);
  const weatherFetchedAtRef = React.useRef<number>(0);
  const prevInitialDataRef = React.useRef<OutingSectionCacheData>(initialData);
  const contentRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (initialData.weatherData !== undefined && weatherFetchedAtRef.current === 0) {
      weatherFetchedAtRef.current = Date.now();
    }
  }, [initialData.weatherData]);

  React.useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  const mergeCache = React.useCallback((patch: OutingSectionCacheData) => {
    setCache((prev) => {
      const next: OutingSectionCacheData = { ...prev, ...patch };
      // Automatically keep Overview counters accurate whenever planning/expense data updates
      if (
        !patch.summary &&
        next.checklists &&
        next.equipment &&
        next.foodItems &&
        next.tasks &&
        next.expensesData
      ) {
        next.summary = derivePlanningSummary({
          checklists: next.checklists,
          equipment: next.equipment,
          foodItems: next.foodItems,
          tasks: next.tasks,
          expensesData: next.expensesData,
        });
      }
      cacheRef.current = next;
      return next;
    });
  }, []);

  // Reconcile fresh SSR props whenever router.refresh() or direct navigation runs
  React.useEffect(() => {
    if (prevInitialDataRef.current === initialData) return;
    prevInitialDataRef.current = initialData;
    if (initialData.weatherData !== undefined) {
      weatherFetchedAtRef.current = Date.now();
    }
    mergeCache(initialData);
  }, [initialData, mergeCache]);

  // Core deduplicated section fetcher (uses lightweight private GET route, never re-runs layout.tsx)
  const fetchSection = React.useCallback(
    async (
      key: OutingTabId | "bundle",
      opts?: { force?: boolean },
    ): Promise<OutingSectionCacheData | null> => {
      if (!opts?.force && key === "bundle" && bundleLoadedRef.current) {
        return cacheRef.current;
      }

      const existing = inFlightRef.current.get(key);
      if (existing) return existing;

      if (key === "weather") {
        setWeatherLoading(true);
      } else if (key === "bundle") {
        setBundleLoading(true);
      } else {
        setLoadingTabs((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      }

      setErrors((prev) => {
        if (!prev[key]) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      const promise = (async () => {
        try {
          const res = await fetch(`/api/outings/${outing.id}/section?tab=${key}`, {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            signal: AbortSignal.timeout(key === "weather" ? 12000 : 10000),
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const json = (await res.json()) as { data?: OutingSectionCacheData };
          if (!json.data) throw new Error("Empty payload");

          if (key === "bundle") {
            bundleLoadedRef.current = true;
          }
          if (key === "weather") {
            weatherFetchedAtRef.current = Date.now();
          }
          mergeCache(json.data);
          return json.data;
        } catch {
          setErrors((prev) => ({
            ...prev,
            [key]:
              key === "weather"
                ? "Could not load live forecast right now."
                : "Could not load this section. Tap retry to try again.",
          }));
          return null;
        } finally {
          inFlightRef.current.delete(key);
          if (key === "weather") {
            setWeatherLoading(false);
          } else if (key === "bundle") {
            setBundleLoading(false);
          } else {
            setLoadingTabs((prev) => {
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
          }
        }
      })();

      inFlightRef.current.set(key, promise);
      return promise;
    },
    [outing.id, mergeCache],
  );

  // One single background idle prefetch loads ALL lightweight DB sections in ~1 parallel round-trip
  // so clicking Checklists, Equipment, Food, Tasks, Expenses, or Map is instant (<16 ms)!
  React.useEffect(() => {
    const startBundle = () => {
      if (bundleLoadedRef.current) return;
      void fetchSection("bundle");
    };

    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      const id = window.requestIdleCallback(startBundle, { timeout: 300 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(startBundle, 120);
    return () => clearTimeout(t);
  }, [fetchSection]);

  // Keep URL shareable/bookmarkable and handle browser back/forward
  React.useEffect(() => {
    const onPopState = () => {
      const raw = new URLSearchParams(window.location.search).get("tab") ?? "overview";
      const match = OUTING_TAB_DEFS.find((d) => d.id === raw)?.id ?? "overview";
      setActiveTab(match);
      setVisitedTabs((prev) => (prev.has(match) ? prev : new Set(prev).add(match)));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const ensureTabLoaded = React.useCallback(
    (tabId: OutingTabId) => {
      if (tabId === "chat") {
        if (!hasTabData("chat", cacheRef.current)) {
          void fetchSection("chat");
        }
        return;
      }

      if (tabId === "weather") {
        const weatherStale =
          outing.destinationLat != null &&
          outing.destinationLng != null &&
          (cacheRef.current.weatherData === undefined ||
            Date.now() - weatherFetchedAtRef.current > WEATHER_TTL_MS);

        if (!hasTabData("weather", cacheRef.current)) {
          // Wait for bundle if already in-flight so checklists/equipment arrive without duplicate SQL
          if (inFlightRef.current.has("bundle")) {
            void inFlightRef.current.get("bundle");
          } else {
            void fetchSection("bundle");
          }
        }
        if (weatherStale && !inFlightRef.current.has("weather")) {
          void fetchSection("weather");
        }
        return;
      }

      if (!hasTabData(tabId, cacheRef.current)) {
        // Reuse the in-flight bundle promise when available instead of issuing a duplicate request
        if (inFlightRef.current.has("bundle")) {
          void inFlightRef.current.get("bundle");
        } else {
          void fetchSection(tabId);
        }
      }
    },
    [fetchSection, outing.destinationLat, outing.destinationLng],
  );

  const switchTab = React.useCallback(
    (tabId: OutingTabId) => {
      setActiveTab(tabId);
      setVisitedTabs((prev) => {
        if (prev.has(tabId)) return prev;
        const next = new Set(prev);
        next.add(tabId);
        return next;
      });

      const href =
        tabId === "overview" ? `/outings/${outing.id}` : `/outings/${outing.id}?tab=${tabId}`;
      if (
        typeof window !== "undefined" &&
        window.location.pathname + window.location.search !== href
      ) {
        window.history.replaceState(window.history.state, "", href);
      }

      ensureTabLoaded(tabId);

      if (tabId === "chat" && typeof contentRef.current?.scrollIntoView === "function") {
        const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        contentRef.current.scrollIntoView({
          block: "nearest",
          behavior: prefersReduced ? "auto" : "smooth",
        });
      }
    },
    [outing.id, ensureTabLoaded],
  );

  const prefetchTab = React.useCallback(
    (tabId: OutingTabId) => {
      if (tabId === "chat" && !hasTabData("chat", cacheRef.current)) {
        void fetchSection("chat");
      } else if (
        tabId !== "weather" &&
        !hasTabData(tabId, cacheRef.current) &&
        !bundleLoadedRef.current
      ) {
        void fetchSection("bundle");
      }
    },
    [fetchSection],
  );

  const refreshSection = React.useCallback(
    async (tab: OutingTabId, opts?: { alsoInvalidate?: OutingTabId[] }) => {
      await fetchSection(tab, { force: true });
      if (opts?.alsoInvalidate?.length) {
        await Promise.all(
          opts.alsoInvalidate.map((extra) => {
            if (extra === "weather") {
              weatherFetchedAtRef.current = 0;
              return Promise.resolve(null);
            }
            return fetchSection(extra, { force: true });
          }),
        );
      }
    },
    [fetchSection],
  );

  const workspaceApi = React.useMemo(
    () => ({ refreshSection, switchTab }),
    [refreshSection, switchTab],
  );

  const prepInsights = React.useMemo(() => {
    if (!visitedTabs.has("weather")) return [];
    const checklists = cache.checklists ?? [];
    const equipment = cache.equipment ?? [];
    const dismissedKeys = cache.dismissedKeys ?? [];
    return generatePreparationInsights({
      activityType: outing.activityType,
      weatherDay: cache.weatherData?.outingDay ?? null,
      existingChecklistLabels: checklists.flatMap((c) => c.items.map((i) => i.label)),
      existingEquipmentNames: equipment.map((e) => e.name),
      missingEssentialCount: equipment.filter(
        (e) => e.isEssential && !e.assignedTo && e.status === "needed",
      ).length,
      dismissedKeys: new Set(dismissedKeys),
    });
  }, [
    visitedTabs,
    cache.checklists,
    cache.equipment,
    cache.dismissedKeys,
    cache.weatherData,
    outing.activityType,
  ]);

  const hasCoords = outing.destinationLat != null && outing.destinationLng != null;
  const activeLoading =
    loadingTabs.has(activeTab) ||
    (!hasTabData(activeTab, cache) &&
      activeTab !== "chat" &&
      activeTab !== "weather" &&
      bundleLoading);

  return (
    <OutingWorkspaceProvider value={workspaceApi}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-ink-muted">
          <Link href="/outings" className="inline-flex items-center gap-1.5 hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Outings
          </Link>
          <span aria-hidden="true" className="text-border-strong">
            /
          </span>
          <Link href={`/groups/${outing.groupId}`} className="hover:text-accent">
            {outing.groupName}
          </Link>
        </div>

        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ActivityBadge activityType={outing.activityType} />
              <OutingStatusBadge status={outing.status} />
            </div>
            <div className="flex items-center gap-1.5">
              {activeTab !== "chat" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onMouseEnter={() => prefetchTab("chat")}
                  onFocus={() => prefetchTab("chat")}
                  onClick={() => switchTab("chat")}
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Open chat
                </Button>
              ) : null}
              <DeleteEntityMenu
                entityType="outing"
                entityId={outing.id}
                entityName={outing.title}
                isOwner={outing.myGroupRole === "owner"}
              />
            </div>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{outing.title}</h1>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
              {formatDateRange(outing.proposedDate, outing.endDate)}
            </span>
            {outing.destinationName ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
                {outing.destinationName}
              </span>
            ) : null}
            <Link
              href={`/groups/${outing.groupId}`}
              className="inline-flex items-center gap-1.5 hover:text-accent"
            >
              <Users className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
              {outing.groupName}
            </Link>
          </div>

          {outing.description ? (
            <p className="max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">
              {outing.description}
            </p>
          ) : null}
        </header>

        <div className="space-y-5">
          {/* Instant client-switched tab strip */}
          <nav
            aria-label="Outing planning sections"
            className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0"
          >
            {OUTING_TAB_DEFS.map(({ id, label, icon: Icon }) => {
              const selected = activeTab === id;
              const tabSpinner =
                selected && (loadingTabs.has(id) || (id === "weather" && weatherLoading));
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchTab(id)}
                  onMouseEnter={() => prefetchTab(id)}
                  onFocus={() => prefetchTab(id)}
                  aria-current={selected ? "page" : undefined}
                  aria-busy={tabSpinner ? true : undefined}
                  data-tab-state={tabSpinner ? "loading" : selected ? "active" : "idle"}
                  className={cn(
                    "inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-100 active:scale-[0.98]",
                    selected
                      ? "border-accent text-accent"
                      : "border-transparent text-ink-muted hover:text-ink",
                  )}
                >
                  {tabSpinner ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Inline subtle error / retry banner for failed section fetch */}
          {errors[activeTab] ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2 text-xs text-destructive"
            >
              <span>{errors[activeTab]}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => void fetchSection(activeTab, { force: true })}
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry
              </Button>
            </div>
          ) : null}

          <div
            ref={contentRef}
            id={activeTab === "chat" ? "outing-chat" : undefined}
            className="scroll-mt-16"
            aria-busy={activeLoading ? true : undefined}
          >
            {/* OVERVIEW (kept alive once visited) */}
            {visitedTabs.has("overview") ? (
              <div className={activeTab === "overview" ? "block" : "hidden"}>
                {cache.summary ? (
                  <div className="space-y-6">
                    <section
                      aria-label="Preparation progress"
                      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
                    >
                      <button
                        type="button"
                        onClick={() => switchTab("checklists")}
                        className="block w-full text-left"
                      >
                        <Card className="h-full p-4 transition-colors hover:border-border-strong">
                          <p className="text-xs text-ink-muted">Checklists</p>
                          <p className="mt-1 text-lg font-bold text-ink">
                            {cache.summary.checklistDone}/{cache.summary.checklistTotal}
                          </p>
                        </Card>
                      </button>
                      <button
                        type="button"
                        onClick={() => switchTab("equipment")}
                        className="block w-full text-left"
                      >
                        <Card className="h-full p-4 transition-colors hover:border-border-strong">
                          <p className="text-xs text-ink-muted">Equipment packed</p>
                          <p className="mt-1 text-lg font-bold text-ink">
                            {cache.summary.equipmentPacked}/{cache.summary.equipmentTotal}
                          </p>
                          {cache.summary.equipmentMissingEssential > 0 ? (
                            <p className="text-[11px] font-medium text-warm">
                              {cache.summary.equipmentMissingEssential} essential unassigned
                            </p>
                          ) : null}
                        </Card>
                      </button>
                      <button
                        type="button"
                        onClick={() => switchTab("food")}
                        className="block w-full text-left"
                      >
                        <Card className="h-full p-4 transition-colors hover:border-border-strong">
                          <p className="text-xs text-ink-muted">Food &amp; supplies</p>
                          <p className="mt-1 text-lg font-bold text-ink">
                            {cache.summary.foodDone}/{cache.summary.foodTotal}
                          </p>
                        </Card>
                      </button>
                      <button
                        type="button"
                        onClick={() => switchTab("tasks")}
                        className="block w-full text-left"
                      >
                        <Card className="h-full p-4 transition-colors hover:border-border-strong">
                          <p className="text-xs text-ink-muted">Tasks done</p>
                          <p className="mt-1 text-lg font-bold text-ink">
                            {cache.summary.tasksDone}/{cache.summary.tasksTotal}
                          </p>
                        </Card>
                      </button>
                      <button
                        type="button"
                        onClick={() => switchTab("expenses")}
                        className="block w-full text-left"
                      >
                        <Card className="h-full p-4 transition-colors hover:border-border-strong">
                          <p className="text-xs text-ink-muted">Total expenses</p>
                          <p className="mt-1 text-lg font-bold text-accent">
                            {formatMinorCurrency(
                              cache.summary.totalExpensesMinor,
                              cache.summary.currencyCode,
                            )}
                          </p>
                        </Card>
                      </button>
                    </section>

                    <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                      <div className="space-y-5">
                        <Card>
                          <CardHeader className="pb-2">
                            <CardTitle className="text-sm">Your attendance</CardTitle>
                            <CardDescription className="text-xs">
                              Let the crew know if you&apos;re in.
                            </CardDescription>
                          </CardHeader>
                          <CardContent>
                            <OutingRsvpControls outingId={outing.id} currentRsvp={outing.myRsvp} />
                          </CardContent>
                        </Card>

                        {editable ? (
                          <>
                            <Card>
                              <CardHeader className="pb-2">
                                <CardTitle className="text-sm">Outing status</CardTitle>
                                <CardDescription className="text-xs">
                                  Confirm, cancel, or archive this outing for the group.
                                </CardDescription>
                              </CardHeader>
                              <CardContent>
                                <OutingStatusActions outingId={outing.id} status={outing.status} />
                              </CardContent>
                            </Card>

                            <Card>
                              <CardHeader>
                                <CardTitle className="text-sm">Edit outing details</CardTitle>
                              </CardHeader>
                              <CardContent>
                                <OutingForm
                                  mode="edit"
                                  outing={{
                                    id: outing.id,
                                    title: outing.title,
                                    description: outing.description,
                                    activityType: outing.activityType,
                                    proposedDate: outing.proposedDate,
                                    endDate: outing.endDate,
                                    destinationName: outing.destinationName,
                                  }}
                                  cancelHref={`/groups/${outing.groupId}`}
                                />
                              </CardContent>
                            </Card>
                          </>
                        ) : null}
                      </div>

                      <section aria-labelledby="participants-heading" className="space-y-3">
                        <h2 id="participants-heading" className="text-base font-semibold text-ink">
                          Participants ({outing.participants.length})
                        </h2>

                        {outing.participants.length === 0 ? (
                          <Card className="p-5 text-sm text-ink-muted">
                            No responses yet. Set your RSVP to kick things off.
                          </Card>
                        ) : (
                          <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
                            {outing.participants.map((person) => (
                              <li
                                key={person.id}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <Avatar
                                    src={person.avatarUrl}
                                    name={person.displayName}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-ink">
                                      {person.displayName}
                                    </p>
                                    <p className="text-xs text-ink-muted capitalize">
                                      {person.role}
                                    </p>
                                  </div>
                                </div>
                                <Badge
                                  variant={
                                    person.rsvpStatus === "going"
                                      ? "accent"
                                      : person.rsvpStatus === "maybe"
                                        ? "warm"
                                        : "outline"
                                  }
                                >
                                  {person.rsvpStatus === "going"
                                    ? "Going"
                                    : person.rsvpStatus === "maybe"
                                      ? "Maybe"
                                      : "Declined"}
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    </div>
                  </div>
                ) : (
                  <TabFallback label="overview" />
                )}
              </div>
            ) : null}

            {/* MAP & TRAVEL (kept alive once visited; Leaflet stays strictly lazy inside) */}
            {visitedTabs.has("map") ? (
              <div className={activeTab === "map" ? "block" : "hidden"}>
                {cache.stops !== undefined ? (
                  <LazyMapTravelPanel
                    outingId={outing.id}
                    destinationName={outing.destinationName}
                    destinationLat={outing.destinationLat ?? null}
                    destinationLng={outing.destinationLng ?? null}
                    stops={cache.stops}
                    canEditDestination={editable}
                    currentUserId={currentUserId}
                    isAdmin={admin}
                  />
                ) : (
                  <TabFallback label="map & travel" />
                )}
              </div>
            ) : null}

            {/* WEATHER & PREP (shows deterministic insights immediately while live forecast loads) */}
            {visitedTabs.has("weather") ? (
              <div className={activeTab === "weather" ? "block space-y-3" : "hidden"}>
                {weatherLoading ? (
                  <div
                    role="status"
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-muted px-3 py-1 text-xs text-ink-muted"
                  >
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Fetching live forecast…
                  </div>
                ) : null}
                {cache.checklists !== undefined || cache.weatherData !== undefined ? (
                  <LazyWeatherInsightsPanel
                    outingId={outing.id}
                    hasCoordinates={hasCoords}
                    latitude={outing.destinationLat ?? null}
                    longitude={outing.destinationLng ?? null}
                    proposedDate={outing.proposedDate}
                    initialWeather={cache.weatherData ?? null}
                    insights={prepInsights}
                    dismissedCount={(cache.dismissedKeys ?? []).length}
                  />
                ) : (
                  <TabFallback label="weather & prep" />
                )}
              </div>
            ) : null}

            {/* CHECKLISTS */}
            {visitedTabs.has("checklists") ? (
              <div className={activeTab === "checklists" ? "block" : "hidden"}>
                {cache.checklists !== undefined ? (
                  <LazyChecklistsPanel
                    outingId={outing.id}
                    activityType={outing.activityType}
                    checklists={cache.checklists}
                  />
                ) : (
                  <TabFallback label="checklists" />
                )}
              </div>
            ) : null}

            {/* EQUIPMENT */}
            {visitedTabs.has("equipment") ? (
              <div className={activeTab === "equipment" ? "block" : "hidden"}>
                {cache.equipment !== undefined && cache.members !== undefined ? (
                  <LazyEquipmentPanel
                    outingId={outing.id}
                    items={cache.equipment}
                    members={cache.members}
                  />
                ) : (
                  <TabFallback label="equipment" />
                )}
              </div>
            ) : null}

            {/* FOOD */}
            {visitedTabs.has("food") ? (
              <div className={activeTab === "food" ? "block" : "hidden"}>
                {cache.foodItems !== undefined && cache.members !== undefined ? (
                  <LazyFoodPanel
                    outingId={outing.id}
                    items={cache.foodItems}
                    members={cache.members}
                  />
                ) : (
                  <TabFallback label="food" />
                )}
              </div>
            ) : null}

            {/* TASKS */}
            {visitedTabs.has("tasks") ? (
              <div className={activeTab === "tasks" ? "block" : "hidden"}>
                {cache.tasks !== undefined && cache.members !== undefined ? (
                  <LazyTasksPanel
                    outingId={outing.id}
                    tasks={cache.tasks}
                    members={cache.members}
                    currentUserId={currentUserId}
                    isAdmin={admin}
                  />
                ) : (
                  <TabFallback label="tasks" />
                )}
              </div>
            ) : null}

            {/* EXPENSES (mounts ONLY MobileMoneyPanel on mobile OR ExpensesPanel on desktop) */}
            {visitedTabs.has("expenses") ? (
              <div className={activeTab === "expenses" ? "block" : "hidden"}>
                {cache.expensesData !== undefined && cache.members !== undefined ? (
                  isDesktop ? (
                    <LazyExpensesPanel
                      outingId={outing.id}
                      groupId={outing.groupId}
                      data={cache.expensesData}
                      members={cache.members}
                      currentUserId={currentUserId}
                      isAdmin={admin}
                      isOwner={outing.myGroupRole === "owner"}
                    />
                  ) : (
                    <LazyMobileMoneyPanel
                      outingId={outing.id}
                      groupId={outing.groupId}
                      data={cache.expensesData}
                      members={cache.members}
                      currentUserId={currentUserId}
                      isAdmin={admin}
                      isOwner={outing.myGroupRole === "owner"}
                    />
                  )
                ) : (
                  <TabFallback label="expenses" />
                )}
              </div>
            ) : null}

            {/* CHAT (kept alive once visited so Realtime channel, scroll, and draft persist!) */}
            {visitedTabs.has("chat") ? (
              <div className={activeTab === "chat" ? "block" : "hidden"}>
                {cache.chat ? (
                  cache.chat.chatData ? (
                    <LazyChatRoom
                      initial={cache.chat.chatData}
                      currentUserId={currentUserId}
                      currentUserName={cache.chat.currentUserName}
                      outingId={outing.id}
                      aiEnabledInChat={cache.chat.aiEnabledInChat}
                      members={cache.members}
                    />
                  ) : (
                    <Card className="p-6 text-center text-sm text-ink-muted">
                      Chat is not available right now. Verify Phase 4 migrations have been applied.
                    </Card>
                  )
                ) : (
                  <TabFallback label="chat" />
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </OutingWorkspaceProvider>
  );
}
