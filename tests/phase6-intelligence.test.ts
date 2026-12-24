// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generatePreparationInsights } from "@/features/intelligence/insights";
import { fetchRoute, formatDistance, formatDuration } from "@/features/intelligence/routing";
import {
  approveInsightSchema,
  coordinateSchema,
  createOutingStopSchema,
  geocodeQuerySchema,
  routeQuerySchema,
  saveDestinationCoordsSchema,
} from "@/features/intelligence/schemas";
import {
  degreesToCompass,
  deriveWeatherWarnings,
  describeWmoCode,
  fetchOutingWeather,
  getDaysFromToday,
  type DailyForecastSummary,
} from "@/features/intelligence/weather";

const SAMPLE_OUTING_ID = "11111111-1111-4111-8111-111111111111";

const BASE_WEATHER_DAY: DailyForecastSummary = {
  date: "2026-12-25",
  tempMaxC: 22,
  tempMinC: 14,
  feelsLikeMaxC: 21,
  feelsLikeMinC: 13,
  rainProbabilityPct: 10,
  precipitationMm: 0,
  windSpeedMaxKmh: 12,
  windDirectionDeg: 180,
  windDirectionLabel: "S",
  weatherCode: 1,
  conditionLabel: "Mainly clear",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 6 intelligence schemas", () => {
  it("validates valid coordinates and rejects out-of-range or non-finite values", () => {
    expect(coordinateSchema.safeParse({ latitude: 32.2432, longitude: 76.3213 }).success).toBe(
      true,
    );
    expect(coordinateSchema.safeParse({ latitude: "32.24", longitude: "-76.32" }).success).toBe(
      true,
    );
    expect(coordinateSchema.safeParse({ latitude: 91, longitude: 0 }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: 0, longitude: -181 }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: Number.NaN, longitude: 0 }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: null, longitude: null }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: "", longitude: "" }).success).toBe(false);
    expect(coordinateSchema.safeParse({ latitude: undefined, longitude: 76 }).success).toBe(false);
  });

  it("validates outing stop creation and normalizes empty optional strings to null", () => {
    const parsed = createOutingStopSchema.safeParse({
      outingId: SAMPLE_OUTING_ID,
      label: "  McLeodganj Trailhead  ",
      stopType: "trailhead",
      address: "   ",
      latitude: 32.24,
      longitude: 76.32,
      notes: "",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.label).toBe("McLeodganj Trailhead");
      expect(parsed.data.address).toBeNull();
      expect(parsed.data.notes).toBeNull();
    }

    expect(
      createOutingStopSchema.safeParse({
        outingId: "not-a-uuid",
        label: "Stop",
        latitude: 32,
        longitude: 76,
      }).success,
    ).toBe(false);
  });

  it("validates destination, geocode, route (2-10 waypoints), and insight approval schemas", () => {
    expect(
      saveDestinationCoordsSchema.safeParse({
        outingId: SAMPLE_OUTING_ID,
        destinationName: "Triund Hill",
        latitude: 32.257,
        longitude: 76.351,
      }).success,
    ).toBe(true);

    expect(geocodeQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(geocodeQuerySchema.safeParse({ q: "Triund" }).success).toBe(true);

    expect(
      routeQuerySchema.safeParse({
        mode: "driving",
        waypoints: [{ latitude: 32.2, longitude: 76.3 }],
      }).success,
    ).toBe(false);
    expect(
      routeQuerySchema.safeParse({
        mode: "cycling",
        waypoints: [
          { latitude: 32.2, longitude: 76.3 },
          { latitude: 32.25, longitude: 76.35 },
        ],
      }).success,
    ).toBe(true);
    expect(
      routeQuerySchema.safeParse({
        mode: "driving",
        waypoints: Array.from({ length: 11 }, (_, i) => ({
          latitude: 32 + i * 0.01,
          longitude: 76,
        })),
      }).success,
    ).toBe(false);

    expect(
      approveInsightSchema.safeParse({
        outingId: SAMPLE_OUTING_ID,
        targetType: "checklist_item",
        title: "Rain poncho",
        category: "clothing",
        insightKey: "weather-rain-gear",
      }).success,
    ).toBe(true);
  });
});

describe("Weather helpers & Open-Meteo adapter", () => {
  it("converts degrees to compass directions and describes WMO weather codes", () => {
    expect(degreesToCompass(0)).toBe("N");
    expect(degreesToCompass(90)).toBe("E");
    expect(degreesToCompass(225)).toBe("SW");
    expect(degreesToCompass(-45)).toBe("NW");
    expect(degreesToCompass(Number.NaN)).toBe("—");

    expect(describeWmoCode(0)).toBe("Clear sky");
    expect(describeWmoCode(65)).toBe("Heavy rain");
    expect(describeWmoCode(95)).toBe("Thunderstorm");
    expect(describeWmoCode(99)).toBe("Thunderstorm with hail");
  });

  it("derives threshold-rule warnings for thunderstorm, rain, wind, cold, and heat", () => {
    const storm = deriveWeatherWarnings({
      ...BASE_WEATHER_DAY,
      weatherCode: 95,
      conditionLabel: "Thunderstorm",
      windSpeedMaxKmh: 50,
      windDirectionLabel: "NW",
      tempMinC: 3,
    });
    expect(storm.every((w) => w.source === "threshold_rule")).toBe(true);
    expect(
      storm.some((w) => w.title === "Thunderstorm risk forecast" && w.severity === "warning"),
    ).toBe(true);
    expect(storm.some((w) => w.title === "Strong winds forecast" && w.severity === "warning")).toBe(
      true,
    );
    expect(storm.some((w) => w.title === "Cold low temperature" && w.severity === "advisory")).toBe(
      true,
    );

    const heat = deriveWeatherWarnings({
      ...BASE_WEATHER_DAY,
      tempMaxC: 39,
      rainProbabilityPct: 65,
      precipitationMm: 6,
      windSpeedMaxKmh: 30,
    });
    expect(heat.some((w) => w.title === "High chance of rain")).toBe(true);
    expect(heat.some((w) => w.title === "Breezy conditions")).toBe(true);
    expect(heat.some((w) => w.title === "High heat forecast")).toBe(true);
  });

  it("calculates day offsets cleanly in UTC", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    expect(getDaysFromToday("2026-12-23", now)).toBe(0);
    expect(getDaysFromToday("2026-12-25", now)).toBe(2);
    expect(getDaysFromToday("2026-12-20", now)).toBe(-3);
    expect(getDaysFromToday("invalid", now)).toBeNull();
  });

  it("parses successful Open-Meteo responses and reports out-of-range / past dates", async () => {
    const today = new Date();
    const plus2 = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 2),
    )
      .toISOString()
      .slice(0, 10);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          current: {
            temperature_2m: 18.4,
            apparent_temperature: 17.2,
            precipitation: 0.2,
            weather_code: 2,
            wind_speed_10m: 11,
            wind_direction_10m: 270,
          },
          daily: {
            time: [plus2],
            weather_code: [61],
            temperature_2m_max: [19],
            temperature_2m_min: [9],
            apparent_temperature_max: [18],
            apparent_temperature_min: [7],
            precipitation_sum: [7.5],
            precipitation_probability_max: [75],
            wind_speed_10m_max: [32],
            wind_direction_10m_dominant: [315],
          },
        }),
      }),
    );

    const okRes = await fetchOutingWeather({
      latitude: 32.2571,
      longitude: 76.3514,
      proposedDate: plus2,
    });
    expect(okRes.status).toBe("ok");
    expect(okRes.provider).toBe("Open-Meteo");
    expect(okRes.current?.windDirectionLabel).toBe("W");
    expect(okRes.outingDay?.rainProbabilityPct).toBe(75);
    expect(okRes.warnings.some((w) => w.title === "High chance of rain")).toBe(true);
    expect(okRes.uncertaintyNote).toContain("Short-range forecast");

    const plus30 = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 30),
    )
      .toISOString()
      .slice(0, 10);
    const farRes = await fetchOutingWeather({
      latitude: 32.2571,
      longitude: 76.3514,
      proposedDate: plus30,
    });
    expect(farRes.status).toBe("out_of_range");
    expect(farRes.outingDay).toBeNull();
    expect(farRes.uncertaintyNote).toContain("16 days");

    const pastRes = await fetchOutingWeather({
      latitude: 32.2571,
      longitude: 76.3514,
      proposedDate: "2020-01-01",
    });
    expect(pastRes.status).toBe("past_date");
  });

  it("handles HTTP errors and AbortError timeouts gracefully", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    const errRes = await fetchOutingWeather({ latitude: 32.2, longitude: 76.3 });
    expect(errRes.status).toBe("error");
    expect(errRes.errorMessage).toContain("503");

    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortErr));
    const timeoutRes = await fetchOutingWeather({ latitude: 32.2, longitude: 76.3 });
    expect(timeoutRes.status).toBe("error");
    expect(timeoutRes.errorMessage).toContain("timed out");
  });
});

describe("Routing helpers & OSRM adapter", () => {
  it("formats distances and durations cleanly", () => {
    expect(formatDistance(450)).toBe("450 m");
    expect(formatDistance(2350)).toBe("2.4 km");
    expect(formatDistance(148200)).toBe("148 km");
    expect(formatDistance(-5)).toBe("—");

    expect(formatDuration(900)).toBe("15 min");
    expect(formatDuration(3600)).toBe("1 hr");
    expect(formatDuration(5400)).toBe("1 hr 30 min");
    expect(formatDuration(Number.NaN)).toBe("—");
  });

  it("rejects fewer than two waypoints without calling fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchRoute({
      mode: "driving",
      waypoints: [{ latitude: 32.2, longitude: 76.3 }],
    });
    expect(res.status).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps OSRM GeoJSON coordinates to [lat, lng] and builds step summaries", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: "Ok",
        routes: [
          {
            distance: 12450,
            duration: 1850,
            geometry: {
              coordinates: [
                [76.32, 32.24],
                [76.35, 32.25],
              ],
            },
            legs: [
              {
                steps: [
                  {
                    name: "Temple Rd",
                    distance: 800,
                    duration: 120,
                    maneuver: { type: "turn", modifier: "left" },
                  },
                ],
              },
            ],
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchRoute({
      mode: "walking",
      waypoints: [
        { latitude: 32.24, longitude: 76.32 },
        { latitude: 32.25, longitude: 76.35 },
      ],
    });
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/route/v1/foot/");
    expect(res.status).toBe("ok");
    expect(res.coordinates).toEqual([
      [32.24, 76.32],
      [32.25, 76.35],
    ]);
    expect(res.steps[0]?.instruction).toBe("Turn left onto Temple Rd");
    expect(res.disclaimer).toContain("Estimated distance and duration");
  });

  it("handles route failure and timeouts gracefully", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ code: "NoRoute", routes: [] }) }),
    );
    const noRoute = await fetchRoute({
      mode: "cycling",
      waypoints: [
        { latitude: 32.2, longitude: 76.3 },
        { latitude: 32.3, longitude: 76.4 },
      ],
    });
    expect(noRoute.status).toBe("error");
    expect(noRoute.errorMessage).toContain("No route could be found");

    const abortErr = new Error("timeout");
    abortErr.name = "AbortError";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortErr));
    const timeoutRes = await fetchRoute({
      mode: "driving",
      waypoints: [
        { latitude: 32.2, longitude: 76.3 },
        { latitude: 32.3, longitude: 76.4 },
      ],
    });
    expect(timeoutRes.status).toBe("error");
    expect(timeoutRes.errorMessage).toContain("timed out");
  });
});

describe("Deterministic preparation insights", () => {
  it("generates weather, activity, route, and planning-gap insights accurately", () => {
    const insights = generatePreparationInsights({
      activityType: "trekking",
      weatherDay: {
        ...BASE_WEATHER_DAY,
        tempMaxC: 33,
        tempMinC: 8,
        rainProbabilityPct: 55,
        precipitationMm: 4,
        windSpeedMaxKmh: 35,
      },
      routeDistanceMeters: 120_000,
      existingChecklistLabels: ["First-aid kit & blister plasters"],
      existingEquipmentNames: [],
      missingEssentialCount: 2,
      dismissedKeys: new Set(["weather-heat-hydration"]),
    });

    const keys = insights.map((i) => i.key);
    expect(keys).toContain("weather-rain-gear");
    expect(keys).toContain("weather-cold-layers");
    expect(keys).toContain("weather-wind-prep");
    expect(keys).toContain("activity-trek-hydration");
    expect(keys).toContain("activity-trek-firstaid");
    expect(keys).toContain("route-long-drive");
    expect(keys).toContain("gap-unassigned-essentials");
    expect(keys).not.toContain("weather-heat-hydration");

    expect(insights.find((i) => i.key === "activity-trek-firstaid")?.alreadyExists).toBe(true);
    expect(insights.find((i) => i.key === "weather-rain-gear")?.alreadyExists).toBe(false);
  });

  it("tailors suggestions for camping, cycling, and road_trip", () => {
    const camp = generatePreparationInsights({
      activityType: "camping",
      weatherDay: { ...BASE_WEATHER_DAY, windSpeedMaxKmh: 48 },
      existingChecklistLabels: [],
      existingEquipmentNames: [],
      missingEssentialCount: 0,
      dismissedKeys: new Set(),
    });
    expect(camp.find((i) => i.key === "weather-wind-prep")?.targetType).toBe("equipment_item");
    expect(camp.some((i) => i.key === "activity-camp-shelter")).toBe(true);

    const cycle = generatePreparationInsights({
      activityType: "cycling",
      weatherDay: null,
      existingChecklistLabels: [],
      existingEquipmentNames: [],
      missingEssentialCount: 0,
      dismissedKeys: new Set(),
    });
    expect(cycle.some((i) => i.key === "activity-cycle-repair")).toBe(true);

    const road = generatePreparationInsights({
      activityType: "road_trip",
      weatherDay: null,
      existingChecklistLabels: [],
      existingEquipmentNames: [],
      missingEssentialCount: 0,
      dismissedKeys: new Set(),
    });
    expect(road.some((i) => i.key === "activity-road-docs")).toBe(true);
  });
});

describe("Phase 6 migration structural & RLS audit", () => {
  it("enables RLS, coordinate bounds, creator/admin stop mutations, and owner-only dismissals", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261224000007_phase6_intelligence.sql"),
      "utf8",
    );

    expect(sql).toContain("destination_lat between -90 and 90");
    expect(sql).toContain("destination_lng between -180 and 180");
    expect(sql).toContain("alter table public.outing_stops enable row level security;");
    expect(sql).toContain(
      "alter table public.outing_insight_dismissals enable row level security;",
    );
    expect(sql).toContain("public.is_outing_member(outing_id)");
    expect(sql).toContain("public.is_outing_admin(outing_id)");
    expect(sql).toContain("outing_stops_update_creator_or_admin");
    expect(sql).toContain("outing_stops_delete_creator_or_admin");
    expect(sql).toContain("insight_dismissals_select_own");
    expect(sql).toContain("insight_dismissals_insert_own");
    expect(sql).toContain("insight_dismissals_delete_own");
    expect(sql).not.toMatch(/using\s*\(\s*true\s*\)/i);
  });
});
