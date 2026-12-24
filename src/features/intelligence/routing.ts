/**
 * Server-side routing via OSRM (configurable via OSRM_BASE_URL for self-hosted production).
 * Clearly labels all distances and durations as estimates — never invents values on failure.
 */

export type TravelMode = "driving" | "walking" | "cycling";

export interface RouteWaypoint {
  latitude: number;
  longitude: number;
}

export interface RouteStepSummary {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface RouteResult {
  status: "ok" | "error";
  provider: string;
  mode: TravelMode;
  distanceMeters: number;
  durationSeconds: number;
  /** [lat, lng] polyline points ready for Leaflet */
  coordinates: [number, number][];
  steps: RouteStepSummary[];
  disclaimer: string;
  errorMessage?: string;
}

const PROFILE_MAP: Record<TravelMode, string> = {
  driving: "driving",
  walking: "foot",
  cycling: "bike",
};

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10_000 ? 0 : 1)} km`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const totalMins = Math.round(seconds / 60);
  if (totalMins < 60) return `${totalMins} min`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins === 0 ? `${hrs} hr` : `${hrs} hr ${mins} min`;
}

export async function fetchRoute(params: {
  mode: TravelMode;
  waypoints: RouteWaypoint[];
}): Promise<RouteResult> {
  const baseUrl = (process.env.OSRM_BASE_URL || "https://router.project-osrm.org").replace(
    /\/+$/,
    "",
  );
  const provider = baseUrl.includes("project-osrm.org") ? "OSRM (public demo)" : "OSRM";
  const disclaimer =
    "Estimated distance and duration based on OpenStreetMap road/path data. Does not include live traffic, road closures, or terrain elevation.";

  if (params.waypoints.length < 2) {
    return {
      status: "error",
      provider,
      mode: params.mode,
      distanceMeters: 0,
      durationSeconds: 0,
      coordinates: [],
      steps: [],
      disclaimer,
      errorMessage: "Add at least two points (e.g., meeting point and destination) for a route.",
    };
  }

  const profile = PROFILE_MAP[params.mode];
  const coordsParam = params.waypoints
    .map((w) => `${w.longitude.toFixed(5)},${w.latitude.toFixed(5)}`)
    .join(";");
  const url = `${baseUrl}/route/v1/${profile}/${coordsParam}?overview=full&geometries=geojson&steps=true`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 1800 }, // 30-min cache for identical public coordinates
    });

    if (!res.ok) {
      return {
        status: "error",
        provider,
        mode: params.mode,
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: [],
        steps: [],
        disclaimer,
        errorMessage: `Routing service returned HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as {
      code?: string;
      routes?: {
        distance: number;
        duration: number;
        geometry?: { coordinates: [number, number][] };
        legs?: {
          steps?: {
            name?: string;
            distance: number;
            duration: number;
            maneuver?: { type?: string; modifier?: string };
          }[];
        }[];
      }[];
    };

    const route = data.routes?.[0];
    if (data.code !== "Ok" || !route) {
      return {
        status: "error",
        provider,
        mode: params.mode,
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: [],
        steps: [],
        disclaimer,
        errorMessage: "No route could be found between these points for this travel mode.",
      };
    }

    const coordinates: [number, number][] = (route.geometry?.coordinates ?? []).map(
      ([lng, lat]) => [lat, lng],
    );

    const steps: RouteStepSummary[] = [];
    for (const leg of route.legs ?? []) {
      for (const s of leg.steps ?? []) {
        if (steps.length >= 25) break;
        const type = (s.maneuver?.type ?? "continue").replace(/_/g, " ");
        const modifier = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : "";
        const onRoad = s.name ? ` onto ${s.name}` : "";
        steps.push({
          instruction: `${type.charAt(0).toUpperCase() + type.slice(1)}${modifier}${onRoad}`,
          distanceMeters: s.distance,
          durationSeconds: s.duration,
        });
      }
    }

    return {
      status: "ok",
      provider,
      mode: params.mode,
      distanceMeters: route.distance,
      durationSeconds: route.duration,
      coordinates,
      steps,
      disclaimer,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    return {
      status: "error",
      provider,
      mode: params.mode,
      distanceMeters: 0,
      durationSeconds: 0,
      coordinates: [],
      steps: [],
      disclaimer,
      errorMessage: isTimeout
        ? "Route calculation timed out. Please retry."
        : "Routing service is currently unavailable.",
    };
  }
}
