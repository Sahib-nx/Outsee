/**
 * Server-side location geocoding via OpenStreetMap Nominatim.
 * Respects Nominatim usage policy with identifying User-Agent, small limit, and short timeout.
 */

export interface GeocodingResult {
  placeId: string;
  name: string;
  displayName: string;
  latitude: number;
  longitude: number;
}

export function buildNominatimUserAgent(
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.NOMINATIM_USER_AGENT?.trim();
  if (explicit) return explicit;
  const contact = env.NOMINATIM_CONTACT?.trim();
  if (contact) return `OutseeApp/1.0 (${contact})`;
  // Do not invent an operator email/URL; operators should set NOMINATIM_USER_AGENT before public launch.
  return "OutseeApp/1.0";
}

export async function searchLocations(query: string): Promise<{
  results: GeocodingResult[];
  error?: string;
}> {
  const clean = query.trim();
  if (clean.length < 2) return { results: [] };

  const base = process.env.NOMINATIM_BASE_URL || "https://nominatim.openstreetmap.org/search";
  const url = new URL(base);
  url.searchParams.set("q", clean);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "5");

  try {
    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": buildNominatimUserAgent(),
        "Accept-Language": "en",
      },
      signal: AbortSignal.timeout(6000),
      next: { revalidate: 3600 },
    });

    if (!res.ok) {
      return { results: [], error: `Location search returned HTTP ${res.status}.` };
    }

    const raw = (await res.json()) as {
      place_id: number | string;
      name?: string;
      display_name: string;
      lat: string;
      lon: string;
    }[];

    const results: GeocodingResult[] = raw
      .map((item) => ({
        placeId: String(item.place_id),
        name: item.name || item.display_name.split(",")[0] || item.display_name,
        displayName: item.display_name,
        latitude: Number(item.lat),
        longitude: Number(item.lon),
      }))
      .filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));

    return { results };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    return {
      results: [],
      error: isTimeout
        ? "Location search timed out. Try again or enter coordinates manually."
        : "Location search is unavailable right now.",
    };
  }
}
