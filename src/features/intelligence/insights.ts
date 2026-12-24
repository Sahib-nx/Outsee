import type { DailyForecastSummary } from "@/features/intelligence/weather";
import type { ChecklistCategory, OutingActivityType } from "@/types/database";

export interface PreparationInsight {
  key: string;
  source: "weather_rule" | "activity_rule" | "route_rule" | "planning_gap";
  severity: "info" | "recommended" | "caution";
  title: string;
  reason: string;
  targetType: "checklist_item" | "equipment_item";
  suggestedItem: string;
  suggestedCategory: ChecklistCategory;
  alreadyExists: boolean;
}

/**
 * Deterministic rule engine for Outing Preparation Insights.
 * Never depends on AI or fabricates weather/safety claims.
 * Users must explicitly approve additions to checklists or equipment lists.
 */
export function generatePreparationInsights(params: {
  activityType: OutingActivityType;
  weatherDay: DailyForecastSummary | null;
  routeDistanceMeters?: number | null;
  existingChecklistLabels: string[];
  existingEquipmentNames: string[];
  missingEssentialCount: number;
  dismissedKeys: Set<string>;
}): PreparationInsight[] {
  const existingSet = new Set(
    [...params.existingChecklistLabels, ...params.existingEquipmentNames].map((s) =>
      s.trim().toLowerCase(),
    ),
  );

  const hasSimilar = (item: string) => {
    const lower = item.trim().toLowerCase();
    for (const ex of existingSet) {
      if (ex === lower || ex.includes(lower) || lower.includes(ex)) return true;
    }
    return false;
  };

  const candidates: Omit<PreparationInsight, "alreadyExists">[] = [];

  // Weather-driven deterministic rules
  const w = params.weatherDay;
  if (w) {
    if ((w.rainProbabilityPct ?? 0) >= 40 || w.precipitationMm >= 2) {
      candidates.push({
        key: "weather-rain-gear",
        source: "weather_rule",
        severity: "caution",
        title: "Pack rain protection",
        reason: `Forecast indicates ${w.rainProbabilityPct ?? 0}% rain chance (${w.precipitationMm.toFixed(1)} mm).`,
        targetType: "checklist_item",
        suggestedItem: "Rain poncho & waterproof pack cover",
        suggestedCategory: "clothing",
      });
    }
    if (w.tempMinC <= 10) {
      candidates.push({
        key: "weather-cold-layers",
        source: "weather_rule",
        severity: "recommended",
        title: "Add warm layering",
        reason: `Forecast low is ${Math.round(w.tempMinC)}°C (feels like ${Math.round(w.feelsLikeMinC)}°C).`,
        targetType: "checklist_item",
        suggestedItem: "Thermal base layer & fleece jacket",
        suggestedCategory: "clothing",
      });
    }
    if (w.tempMaxC >= 32) {
      candidates.push({
        key: "weather-heat-hydration",
        source: "weather_rule",
        severity: "recommended",
        title: "Extra hydration & sun protection",
        reason: `Forecast high is ${Math.round(w.tempMaxC)}°C.`,
        targetType: "checklist_item",
        suggestedItem: "Extra 1L water & electrolytes",
        suggestedCategory: "food",
      });
    }
    if (w.windSpeedMaxKmh >= 28) {
      candidates.push({
        key: "weather-wind-prep",
        source: "weather_rule",
        severity: w.windSpeedMaxKmh >= 45 ? "caution" : "recommended",
        title: "Prepare for windy conditions",
        reason: `Winds forecast up to ${Math.round(w.windSpeedMaxKmh)} km/h (${w.windDirectionLabel}).`,
        targetType: params.activityType === "camping" ? "equipment_item" : "checklist_item",
        suggestedItem:
          params.activityType === "camping" ? "Extra tent stakes & guy lines" : "Windcheater shell",
        suggestedCategory: params.activityType === "camping" ? "essentials" : "clothing",
      });
    }
  }

  // Activity-driven deterministic rules
  if (params.activityType === "trekking") {
    candidates.push({
      key: "activity-trek-hydration",
      source: "activity_rule",
      severity: "recommended",
      title: "Trail hydration & energy snacks",
      reason: "Recommended for trekking routes where refill stops may be limited.",
      targetType: "checklist_item",
      suggestedItem: "Electrolytes & trail snacks",
      suggestedCategory: "food",
    });
    candidates.push({
      key: "activity-trek-firstaid",
      source: "activity_rule",
      severity: "recommended",
      title: "First-aid & blister care",
      reason: "Useful safety baseline for any trek.",
      targetType: "checklist_item",
      suggestedItem: "First-aid kit & blister plasters",
      suggestedCategory: "safety",
    });
  } else if (params.activityType === "camping") {
    candidates.push({
      key: "activity-camp-shelter",
      source: "activity_rule",
      severity: "recommended",
      title: "Verify shelter & light gear",
      reason: "Overnight camping requires assigned shelter and lighting.",
      targetType: "equipment_item",
      suggestedItem: "Camp lantern & spare batteries",
      suggestedCategory: "safety",
    });
  } else if (params.activityType === "cycling") {
    candidates.push({
      key: "activity-cycle-repair",
      source: "activity_rule",
      severity: "recommended",
      title: "Carry puncture repair essentials",
      reason: "Keeps group rides moving smoothly if a tire goes flat.",
      targetType: "equipment_item",
      suggestedItem: "Spare tube, levers & mini pump",
      suggestedCategory: "essentials",
    });
  } else if (params.activityType === "road_trip") {
    candidates.push({
      key: "activity-road-docs",
      source: "activity_rule",
      severity: "recommended",
      title: "Keep vehicle documents handy",
      reason: "Speeds up checkpoints and roadside emergencies.",
      targetType: "checklist_item",
      suggestedItem: "Driver license, registration & insurance",
      suggestedCategory: "documents",
    });
  }

  // Route-distance rule
  if (params.routeDistanceMeters && params.routeDistanceMeters >= 100_000) {
    candidates.push({
      key: "route-long-drive",
      source: "route_rule",
      severity: "info",
      title: "Plan comfort & fuel stops",
      reason: `Estimated route is ${(params.routeDistanceMeters / 1000).toFixed(0)} km.`,
      targetType: "checklist_item",
      suggestedItem: "Offline maps & car phone charger",
      suggestedCategory: "essentials",
    });
  }

  // Phase 3 planning gap reminder
  if (params.missingEssentialCount > 0) {
    candidates.push({
      key: "gap-unassigned-essentials",
      source: "planning_gap",
      severity: "caution",
      title: `${params.missingEssentialCount} essential equipment item(s) unassigned`,
      reason: "Assign a group member in the Equipment tab so essentials are covered.",
      targetType: "equipment_item",
      suggestedItem: "Assign essential gear owners",
      suggestedCategory: "essentials",
    });
  }

  return candidates
    .filter((c) => !params.dismissedKeys.has(c.key))
    .map((c) => ({
      ...c,
      alreadyExists: c.source !== "planning_gap" && hasSimilar(c.suggestedItem),
    }));
}
