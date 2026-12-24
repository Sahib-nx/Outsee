/**
 * Server-side Weather Intelligence via Open-Meteo (no API key required for non-commercial dev).
 * Official docs: https://open-meteo.com/en/docs
 * Forecast horizon: up to 16 days. Longer-range dates explicitly return availability='out_of_range'.
 */

export interface CurrentWeatherSummary {
  temperatureC: number;
  feelsLikeC: number;
  precipitationMm: number;
  windSpeedKmh: number;
  windDirectionDeg: number;
  windDirectionLabel: string;
  weatherCode: number;
  conditionLabel: string;
}

export interface DailyForecastSummary {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  feelsLikeMaxC: number;
  feelsLikeMinC: number;
  rainProbabilityPct: number | null;
  precipitationMm: number;
  windSpeedMaxKmh: number;
  windDirectionDeg: number;
  windDirectionLabel: string;
  weatherCode: number;
  conditionLabel: string;
}

export interface WeatherWarning {
  severity: "advisory" | "warning";
  title: string;
  detail: string;
  source: "threshold_rule";
}

export interface OutingWeatherResult {
  status: "ok" | "out_of_range" | "past_date" | "error";
  provider: "Open-Meteo";
  fetchedAt: string;
  latitude: number;
  longitude: number;
  current: CurrentWeatherSummary | null;
  outingDay: DailyForecastSummary | null;
  uncertaintyNote: string;
  warnings: WeatherWarning[];
  errorMessage?: string;
}

const COMPASS_DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export function degreesToCompass(deg: number): string {
  if (!Number.isFinite(deg)) return "—";
  const normalized = ((deg % 360) + 360) % 360;
  return COMPASS_DIRS[Math.round(normalized / 45) % 8] ?? "N";
}

export function describeWmoCode(code: number): string {
  if (code === 0) return "Clear sky";
  if (code === 1) return "Mainly clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Foggy";
  if (code >= 51 && code <= 55) return "Drizzle";
  if (code === 56 || code === 57) return "Freezing drizzle";
  if (code >= 61 && code <= 65) return code === 65 ? "Heavy rain" : "Rain";
  if (code === 66 || code === 67) return "Freezing rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return code === 82 ? "Heavy rain showers" : "Rain showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code === 95) return "Thunderstorm";
  if (code === 96 || code === 99) return "Thunderstorm with hail";
  return "Variable conditions";
}

export function deriveWeatherWarnings(day: DailyForecastSummary): WeatherWarning[] {
  const warnings: WeatherWarning[] = [];

  if (day.weatherCode >= 95) {
    warnings.push({
      severity: "warning",
      title: "Thunderstorm risk forecast",
      detail: `${day.conditionLabel} is forecast. Verify official local meteorological advisories before heading out.`,
      source: "threshold_rule",
    });
  } else if (day.weatherCode === 65 || day.weatherCode === 82 || day.precipitationMm >= 15) {
    warnings.push({
      severity: "warning",
      title: "Heavy precipitation expected",
      detail: `Around ${day.precipitationMm.toFixed(1)} mm of rain is forecast. Check official trail/road advisories.`,
      source: "threshold_rule",
    });
  } else if ((day.rainProbabilityPct ?? 0) >= 60 || day.precipitationMm >= 5) {
    warnings.push({
      severity: "advisory",
      title: "High chance of rain",
      detail: `Rain probability is ${day.rainProbabilityPct ?? 0}% (${day.precipitationMm.toFixed(1)} mm expected).`,
      source: "threshold_rule",
    });
  }

  if (day.windSpeedMaxKmh >= 45) {
    warnings.push({
      severity: "warning",
      title: "Strong winds forecast",
      detail: `Peak winds around ${Math.round(day.windSpeedMaxKmh)} km/h (${day.windDirectionLabel}). Exposed ridges and tents need extra care.`,
      source: "threshold_rule",
    });
  } else if (day.windSpeedMaxKmh >= 28) {
    warnings.push({
      severity: "advisory",
      title: "Breezy conditions",
      detail: `Winds up to ${Math.round(day.windSpeedMaxKmh)} km/h (${day.windDirectionLabel}).`,
      source: "threshold_rule",
    });
  }

  if (day.tempMinC <= 5) {
    warnings.push({
      severity: "advisory",
      title: "Cold low temperature",
      detail: `Lows near ${Math.round(day.tempMinC)}°C (feels like ${Math.round(day.feelsLikeMinC)}°C).`,
      source: "threshold_rule",
    });
  } else if (day.tempMaxC >= 36) {
    warnings.push({
      severity: "advisory",
      title: "High heat forecast",
      detail: `Highs near ${Math.round(day.tempMaxC)}°C (feels like ${Math.round(day.feelsLikeMaxC)}°C).`,
      source: "threshold_rule",
    });
  }

  return warnings;
}

export function getDaysFromToday(
  dateStr: string | null | undefined,
  now = new Date(),
): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const target = new Date(`${dateStr}T00:00:00Z`);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target.getTime() - todayUtc) / (24 * 60 * 60 * 1000));
}

export async function fetchOutingWeather(params: {
  latitude: number;
  longitude: number;
  proposedDate?: string | null;
  signal?: AbortSignal;
}): Promise<OutingWeatherResult> {
  const fetchedAt = new Date().toISOString();
  // Round to 3 decimal places (~110 m) for safe public forecast cache reuse
  const lat = Number(params.latitude.toFixed(3));
  const lng = Number(params.longitude.toFixed(3));

  const dayOffset = getDaysFromToday(params.proposedDate);
  const uncertaintyNote =
    dayOffset === null
      ? "Showing current conditions. Set a proposed date for a specific outing-day forecast."
      : dayOffset < 0
        ? "The proposed date is in the past; showing current conditions only."
        : dayOffset <= 3
          ? "Short-range forecast (higher confidence; check again close to departure)."
          : dayOffset <= 7
            ? "Medium-range forecast (moderate confidence; timing and rain totals may shift)."
            : dayOffset <= 16
              ? "Extended forecast (lower confidence; treat as a rough planning guide only)."
              : "Forecast unavailable: Open-Meteo provides reliable forecast data only up to 16 days ahead.";

  const apiUrl = new URL(
    process.env.OPEN_METEO_BASE_URL || "https://api.open-meteo.com/v1/forecast",
  );
  apiUrl.searchParams.set("latitude", String(lat));
  apiUrl.searchParams.set("longitude", String(lng));
  apiUrl.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m",
  );
  apiUrl.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant",
  );
  apiUrl.searchParams.set(
    "forecast_days",
    dayOffset !== null && dayOffset >= 7 && dayOffset <= 16 ? "16" : "7",
  );
  apiUrl.searchParams.set("timezone", "auto");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  const onParentAbort = () => controller.abort();
  if (params.signal) {
    params.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  try {
    const res = await fetch(apiUrl.toString(), {
      signal: controller.signal,
      next: { revalidate: 900 }, // Cache public forecast for 15 min
    });

    if (!res.ok) {
      return {
        status: "error",
        provider: "Open-Meteo",
        fetchedAt,
        latitude: lat,
        longitude: lng,
        current: null,
        outingDay: null,
        uncertaintyNote,
        warnings: [],
        errorMessage: `Weather provider returned HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as {
      current?: {
        temperature_2m: number;
        apparent_temperature: number;
        precipitation: number;
        weather_code: number;
        wind_speed_10m: number;
        wind_direction_10m: number;
      };
      daily?: {
        time: string[];
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        apparent_temperature_max: number[];
        apparent_temperature_min: number[];
        precipitation_sum: number[];
        precipitation_probability_max?: (number | null)[];
        wind_speed_10m_max: number[];
        wind_direction_10m_dominant: number[];
      };
    };

    const current: CurrentWeatherSummary | null = data.current
      ? {
          temperatureC: data.current.temperature_2m,
          feelsLikeC: data.current.apparent_temperature,
          precipitationMm: data.current.precipitation,
          windSpeedKmh: data.current.wind_speed_10m,
          windDirectionDeg: data.current.wind_direction_10m,
          windDirectionLabel: degreesToCompass(data.current.wind_direction_10m),
          weatherCode: data.current.weather_code,
          conditionLabel: describeWmoCode(data.current.weather_code),
        }
      : null;

    let outingDay: DailyForecastSummary | null = null;
    if (params.proposedDate && data.daily?.time) {
      const idx = data.daily.time.indexOf(params.proposedDate);
      if (idx >= 0) {
        const wCode = data.daily.weather_code[idx] ?? 0;
        const windDeg = data.daily.wind_direction_10m_dominant[idx] ?? 0;
        outingDay = {
          date: params.proposedDate,
          tempMaxC: data.daily.temperature_2m_max[idx] ?? 0,
          tempMinC: data.daily.temperature_2m_min[idx] ?? 0,
          feelsLikeMaxC: data.daily.apparent_temperature_max[idx] ?? 0,
          feelsLikeMinC: data.daily.apparent_temperature_min[idx] ?? 0,
          rainProbabilityPct: data.daily.precipitation_probability_max?.[idx] ?? null,
          precipitationMm: data.daily.precipitation_sum[idx] ?? 0,
          windSpeedMaxKmh: data.daily.wind_speed_10m_max[idx] ?? 0,
          windDirectionDeg: windDeg,
          windDirectionLabel: degreesToCompass(windDeg),
          weatherCode: wCode,
          conditionLabel: describeWmoCode(wCode),
        };
      }
    }

    const status: OutingWeatherResult["status"] =
      dayOffset !== null && dayOffset > 16
        ? "out_of_range"
        : dayOffset !== null && dayOffset < 0
          ? "past_date"
          : "ok";

    return {
      status,
      provider: "Open-Meteo",
      fetchedAt,
      latitude: lat,
      longitude: lng,
      current,
      outingDay,
      uncertaintyNote,
      warnings: outingDay ? deriveWeatherWarnings(outingDay) : [],
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    return {
      status: "error",
      provider: "Open-Meteo",
      fetchedAt,
      latitude: lat,
      longitude: lng,
      current: null,
      outingDay: null,
      uncertaintyNote,
      warnings: [],
      errorMessage: isTimeout
        ? "Weather request timed out. Please retry."
        : "Unable to reach weather service right now.",
    };
  } finally {
    clearTimeout(timeoutId);
    if (params.signal) {
      params.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
