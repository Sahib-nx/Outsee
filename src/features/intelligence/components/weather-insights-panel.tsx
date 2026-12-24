"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Loader2,
  RefreshCw,
  RotateCcw,
  Thermometer,
  Wind,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  approveInsightToListAction,
  dismissInsightAction,
  restoreInsightsAction,
} from "@/features/intelligence/actions";
import type { PreparationInsight } from "@/features/intelligence/insights";
import type { OutingWeatherResult } from "@/features/intelligence/weather";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import { formatRelativeTime } from "@/lib/utils";

interface WeatherInsightsPanelProps {
  outingId: string;
  hasCoordinates: boolean;
  latitude: number | null;
  longitude: number | null;
  proposedDate: string | null;
  initialWeather: OutingWeatherResult | null;
  insights: PreparationInsight[];
  dismissedCount: number;
}

export function WeatherInsightsPanel({
  outingId,
  hasCoordinates,
  latitude,
  longitude,
  proposedDate,
  initialWeather,
  insights,
  dismissedCount,
}: WeatherInsightsPanelProps) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(
    (alsoInvalidate?: ("checklists" | "equipment" | "overview")[]) => {
      if (workspace) {
        void workspace.refreshSection("weather", { alsoInvalidate });
      } else {
        router.refresh();
      }
    },
    [workspace, router],
  );
  const [localWeather, setLocalWeather] = React.useState<OutingWeatherResult | null>(null);
  const weather = localWeather ?? initialWeather;
  const [refreshing, setRefreshing] = React.useState(false);
  const [editedTitles, setEditedTitles] = React.useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  const handleRefreshWeather = async () => {
    if (latitude === null || longitude === null) return;
    setRefreshing(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        lat: String(latitude),
        lng: String(longitude),
        ...(proposedDate ? { date: proposedDate } : {}),
      });
      const res = await fetch(`/api/intelligence/weather?${qs.toString()}`);
      const json = (await res.json()) as OutingWeatherResult;
      setLocalWeather(json);
    } catch {
      setFeedback({ ok: false, text: "Could not refresh forecast right now." });
    } finally {
      setRefreshing(false);
    }
  };

  const handleApprove = async (insight: PreparationInsight) => {
    setFeedback(null);
    setBusyKey(insight.key);
    const title = (editedTitles[insight.key] ?? insight.suggestedItem).trim();
    const res = await approveInsightToListAction({
      outingId,
      targetType: insight.targetType,
      title,
      category: insight.suggestedCategory,
      insightKey: insight.key,
    });
    setBusyKey(null);
    setFeedback({ ok: res.ok, text: res.ok ? (res.message ?? "Added.") : res.error });
    if (res.ok) {
      refresh(
        insight.targetType === "checklist_item"
          ? ["checklists", "overview"]
          : ["equipment", "overview"],
      );
    }
  };

  const handleDismiss = async (key: string) => {
    setBusyKey(key);
    await dismissInsightAction(outingId, key);
    setBusyKey(null);
    refresh();
  };

  return (
    <div className="space-y-5">
      {feedback ? (
        <div
          role={feedback.ok ? "status" : "alert"}
          className={`rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.ok
              ? "border-accent/25 bg-accent-soft text-accent"
              : "border-destructive/30 bg-destructive-soft text-destructive"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {/* Weather Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Weather Intelligence</CardTitle>
              <CardDescription className="text-xs">
                {weather ? (
                  <>
                    Weather data by{" "}
                    <a
                      href="https://open-meteo.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-accent underline underline-offset-2"
                    >
                      Open-Meteo.com
                    </a>{" "}
                    (
                    <a
                      href="https://creativecommons.org/licenses/by/4.0/"
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-ink"
                    >
                      CC BY 4.0
                    </a>
                    ) · Updated {formatRelativeTime(weather.fetchedAt)}
                  </>
                ) : (
                  "Set destination coordinates to fetch live weather."
                )}
              </CardDescription>
            </div>
            {hasCoordinates ? (
              <Button
                size="sm"
                variant="outline"
                disabled={refreshing}
                onClick={() => void handleRefreshWeather()}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Refresh
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!hasCoordinates ? (
            <div className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-ink-muted">
              No destination coordinates saved yet.{" "}
              <Link
                href={`/outings/${outingId}?tab=map`}
                className="font-medium text-accent hover:underline"
              >
                Pick a location in Map &amp; Travel
              </Link>
              .
            </div>
          ) : weather?.status === "error" ? (
            <div
              role="alert"
              className="rounded-lg bg-destructive-soft p-3 text-xs text-destructive"
            >
              {weather.errorMessage ?? "Weather data unavailable."}{" "}
              <button
                type="button"
                onClick={() => void handleRefreshWeather()}
                className="font-semibold underline"
              >
                Retry
              </button>
            </div>
          ) : weather ? (
            <>
              <div className="rounded-lg bg-surface-muted/60 px-3 py-2 text-xs text-ink-muted">
                {weather.uncertaintyNote}
              </div>

              {/* Warnings */}
              {weather.warnings.map((w, i) => (
                <div
                  key={i}
                  role="status"
                  className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${
                    w.severity === "warning"
                      ? "border-destructive/30 bg-destructive-soft text-destructive"
                      : "border-warm/30 bg-warm-soft text-ink"
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">
                      {w.title}{" "}
                      <span className="font-normal opacity-75">(forecast threshold rule)</span>
                    </p>
                    <p className="opacity-90">{w.detail}</p>
                  </div>
                </div>
              ))}

              <div className="grid gap-3 sm:grid-cols-2">
                {weather.current ? (
                  <div className="rounded-xl border border-border p-3.5">
                    <p className="text-xs font-medium text-ink-muted">Current conditions</p>
                    <p className="mt-1 text-2xl font-bold text-ink">
                      {Math.round(weather.current.temperatureC)}°C
                    </p>
                    <p className="text-xs text-ink-muted">
                      {weather.current.conditionLabel} · feels like{" "}
                      {Math.round(weather.current.feelsLikeC)}°C
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-3 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
                        {weather.current.precipitationMm.toFixed(1)} mm
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                        {Math.round(weather.current.windSpeedKmh)} km/h{" "}
                        {weather.current.windDirectionLabel}
                      </span>
                    </div>
                  </div>
                ) : null}

                {weather.outingDay ? (
                  <div className="rounded-xl border border-accent/25 bg-accent-soft/40 p-3.5">
                    <p className="text-xs font-medium text-accent">
                      Outing forecast · {weather.outingDay.date}
                    </p>
                    <p className="mt-1 flex items-baseline gap-2 text-2xl font-bold text-ink">
                      <Thermometer className="h-4 w-4 text-accent" aria-hidden="true" />
                      {Math.round(weather.outingDay.tempMinC)}° –{" "}
                      {Math.round(weather.outingDay.tempMaxC)}°C
                    </p>
                    <p className="text-xs text-ink-muted">
                      {weather.outingDay.conditionLabel} · feels{" "}
                      {Math.round(weather.outingDay.feelsLikeMinC)}°–
                      {Math.round(weather.outingDay.feelsLikeMaxC)}°C
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-3 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
                        {weather.outingDay.rainProbabilityPct ?? "—"}% (
                        {weather.outingDay.precipitationMm.toFixed(1)} mm)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                        {Math.round(weather.outingDay.windSpeedMaxKmh)} km/h{" "}
                        {weather.outingDay.windDirectionLabel}
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* Deterministic Preparation Insights */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Preparation Insights</CardTitle>
              <CardDescription className="text-xs">
                Deterministic general suggestions based on activity, weather, and existing Phase 3
                lists. Approve explicitly to add an item.
              </CardDescription>
            </div>
            {dismissedCount > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await restoreInsightsAction(outingId);
                  refresh();
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore {dismissedCount}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {insights.length === 0 ? (
            <p className="py-4 text-center text-sm text-ink-muted">
              No pending suggestions right now. Your outing prep looks solid!
            </p>
          ) : (
            insights.map((insight) => (
              <div
                key={insight.key}
                className="space-y-2.5 rounded-xl border border-border bg-surface-muted/30 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-ink">{insight.title}</span>
                      <Badge
                        variant={
                          insight.severity === "caution"
                            ? "warm"
                            : insight.severity === "recommended"
                              ? "accent"
                              : "outline"
                        }
                      >
                        General suggestion
                      </Badge>
                      {insight.alreadyExists ? (
                        <Badge variant="default">
                          <CheckCircle2 className="h-3 w-3" /> Already listed
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-ink-muted">{insight.reason}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Dismiss ${insight.title}`}
                    onClick={() => void handleDismiss(insight.key)}
                    className="rounded p-1 text-ink-subtle hover:bg-surface-muted hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {insight.source !== "planning_gap" && !insight.alreadyExists ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={editedTitles[insight.key] ?? insight.suggestedItem}
                      onChange={(e) =>
                        setEditedTitles((prev) => ({ ...prev, [insight.key]: e.target.value }))
                      }
                      className="h-8 max-w-sm text-xs"
                      aria-label={`Edit item for ${insight.title}`}
                    />
                    <Button
                      size="sm"
                      disabled={busyKey === insight.key}
                      onClick={() => void handleApprove(insight)}
                    >
                      {busyKey === insight.key ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      Add to {insight.targetType === "equipment_item" ? "Equipment" : "Checklist"}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
