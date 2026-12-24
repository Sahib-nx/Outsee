"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Bike,
  Car,
  Compass,
  Footprints,
  Loader2,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  addOutingStopAction,
  deleteOutingStopAction,
  saveDestinationCoordsAction,
  updateOutingStopAction,
} from "@/features/intelligence/actions";
import type { MapMarkerPoint } from "@/features/intelligence/components/leaflet-map";
import type { GeocodingResult } from "@/features/intelligence/geocoding";
import type { OutingStopView } from "@/features/intelligence/queries";
import {
  formatDistance,
  formatDuration,
  type RouteResult,
  type TravelMode,
} from "@/features/intelligence/routing";
import { STOP_TYPE_LABELS } from "@/features/intelligence/schemas";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import type { OutingStopType } from "@/types/database";

// Strictly lazy-load Leaflet only when the user opts to open the interactive map
const LazyLeafletMap = dynamic(
  () => import("@/features/intelligence/components/leaflet-map").then((m) => m.LeafletMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] w-full items-center justify-center rounded-xl border border-border bg-surface-muted text-sm text-ink-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
        Loading interactive map…
      </div>
    ),
  },
);

const STOP_COLORS: Record<OutingStopType, string> = {
  destination: "#1f5c45",
  meeting_point: "#2563eb",
  trailhead: "#b85d22",
  campsite: "#7c3aed",
  viewpoint: "#0f766e",
  fuel: "#475569",
  food: "#ca8a04",
  other: "#52525b",
};

interface MapTravelPanelProps {
  outingId: string;
  destinationName: string | null;
  destinationLat: number | null;
  destinationLng: number | null;
  stops: OutingStopView[];
  canEditDestination: boolean;
  currentUserId: string;
  isAdmin: boolean;
}

function OsmAttributionLink() {
  return (
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2 hover:text-ink"
    >
      © OpenStreetMap contributors
    </a>
  );
}

export function MapTravelPanel({
  outingId,
  destinationName,
  destinationLat,
  destinationLng,
  stops,
  canEditDestination,
  currentUserId,
  isAdmin,
}: MapTravelPanelProps) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refreshStops = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("map");
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  const [showMap, setShowMap] = React.useState(false);

  // Optimistic local overrides keyed by stop id so edits reflect instantly on markers/routes
  const [stopOverrides, setStopOverrides] = React.useState<Record<string, OutingStopView>>({});
  const effectiveStops = React.useMemo(() => {
    const merged = stops.map((s) => stopOverrides[s.id] ?? s);
    return [...merged].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [stops, stopOverrides]);

  // Geocoding search state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [searchResults, setSearchResults] = React.useState<GeocodingResult[]>([]);
  const [searchError, setSearchError] = React.useState<string | null>(null);

  // Add stop form state
  const [stopLabel, setStopLabel] = React.useState("");
  const [stopType, setStopType] = React.useState<OutingStopType>("meeting_point");
  const [stopLat, setStopLat] = React.useState("");
  const [stopLng, setStopLng] = React.useState("");
  const [stopAddress, setStopAddress] = React.useState("");
  const [stopNotes, setStopNotes] = React.useState("");

  // Edit stop form state
  const [editingStopId, setEditingStopId] = React.useState<string | null>(null);
  const [editLabel, setEditLabel] = React.useState("");
  const [editType, setEditType] = React.useState<OutingStopType>("meeting_point");
  const [editAddress, setEditAddress] = React.useState("");
  const [editLat, setEditLat] = React.useState("");
  const [editLng, setEditLng] = React.useState("");
  const [editNotes, setEditNotes] = React.useState("");
  const [editSortOrder, setEditSortOrder] = React.useState("0");

  const [busy, setBusy] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  // Travel / Routing state
  const [travelMode, setTravelMode] = React.useState<TravelMode>("driving");
  const [route, setRoute] = React.useState<RouteResult | null>(null);
  const [routingBusy, setRoutingBusy] = React.useState(false);

  const markers = React.useMemo<MapMarkerPoint[]>(() => {
    const list: MapMarkerPoint[] = [];
    for (const s of effectiveStops) {
      list.push({
        id: s.id,
        label: s.label,
        sublabel: `${STOP_TYPE_LABELS[s.stopType]}${s.address ? ` · ${s.address}` : ""}`,
        latitude: s.latitude,
        longitude: s.longitude,
        color: STOP_COLORS[s.stopType],
      });
    }
    if (destinationLat !== null && destinationLng !== null) {
      list.push({
        id: "destination",
        label: destinationName ?? "Destination",
        sublabel: "Outing destination",
        latitude: destinationLat,
        longitude: destinationLng,
        color: STOP_COLORS.destination,
      });
    }
    return list;
  }, [effectiveStops, destinationName, destinationLat, destinationLng]);

  const startEditingStop = (stop: OutingStopView) => {
    setFeedback(null);
    setEditingStopId(stop.id);
    setEditLabel(stop.label);
    setEditType(stop.stopType);
    setEditAddress(stop.address ?? "");
    setEditLat(String(stop.latitude));
    setEditLng(String(stop.longitude));
    setEditNotes(stop.notes ?? "");
    setEditSortOrder(String(stop.sortOrder));
  };

  const cancelEditingStop = () => {
    setEditingStopId(null);
  };

  const handleCalculateRoute = React.useCallback(
    async (stopsOverride?: OutingStopView[], modeOverride?: TravelMode) => {
      const targetStops = stopsOverride ?? effectiveStops;
      const targetMode = modeOverride ?? travelMode;
      const waypoints = [
        ...targetStops.map((s) => ({ latitude: s.latitude, longitude: s.longitude })),
        ...(destinationLat !== null && destinationLng !== null
          ? [{ latitude: destinationLat, longitude: destinationLng }]
          : []),
      ];

      if (waypoints.length < 2) {
        setRoute(null);
        setFeedback({
          ok: false,
          text: "Add at least one meeting point alongside a destination to calculate a route.",
        });
        return;
      }

      setRoutingBusy(true);
      setFeedback(null);
      try {
        const res = await fetch("/api/intelligence/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: targetMode, waypoints: waypoints.slice(0, 10) }),
        });
        const json = (await res.json()) as RouteResult & { error?: string };
        if (!res.ok || json.status === "error") {
          setRoute({
            status: "error",
            provider: json.provider ?? "OSRM",
            mode: targetMode,
            distanceMeters: 0,
            durationSeconds: 0,
            coordinates: [],
            steps: [],
            disclaimer: json.disclaimer ?? "",
            errorMessage: json.errorMessage ?? json.error ?? "Route could not be calculated.",
          });
        } else {
          setRoute(json);
          setShowMap(true);
        }
      } catch {
        setFeedback({ ok: false, text: "Could not reach routing service right now." });
      } finally {
        setRoutingBusy(false);
      }
    },
    [effectiveStops, destinationLat, destinationLng, travelMode],
  );

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setSearchError(null);
    setSearching(true);
    try {
      const res = await fetch(
        `/api/intelligence/geocode?q=${encodeURIComponent(searchQuery.trim())}`,
      );
      const json = (await res.json()) as { results?: GeocodingResult[]; error?: string };
      if (!res.ok) {
        setSearchError(json.error ?? "Location search failed.");
        setSearchResults([]);
      } else {
        setSearchResults(json.results ?? []);
        if ((json.results ?? []).length === 0) {
          setSearchError("No matching locations found. Try a broader search or click the map.");
        }
      }
    } catch {
      setSearchError("Could not reach location search service.");
    } finally {
      setSearching(false);
    }
  };

  const handleUseMyLocation = () => {
    setFeedback(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setFeedback({ ok: false, text: "Geolocation is not supported in this browser." });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(5);
        const lng = pos.coords.longitude.toFixed(5);
        if (editingStopId) {
          setEditLat(lat);
          setEditLng(lng);
          setFeedback({ ok: true, text: "Edit coordinates filled from your device location." });
        } else {
          setStopLat(lat);
          setStopLng(lng);
          if (!stopLabel) setStopLabel("My meeting point");
          setFeedback({ ok: true, text: "Coordinates filled from your device location." });
        }
      },
      () => {
        setFeedback({
          ok: false,
          text: "Location permission denied. Search by place name or pick a point on the map instead.",
        });
      },
      { timeout: 8000 },
    );
  };

  const handleSaveDestination = async (r: GeocodingResult) => {
    setFeedback(null);
    setBusy("dest");
    const res = await saveDestinationCoordsAction({
      outingId,
      destinationName: r.name,
      latitude: r.latitude,
      longitude: r.longitude,
    });
    setBusy(null);
    setFeedback({ ok: res.ok, text: res.ok ? (res.message ?? "Saved.") : res.error });
    if (res.ok) {
      setSearchResults([]);
      setRoute(null);
      router.refresh();
    }
  };

  const handleAddStop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy === "stop") return;
    setFeedback(null);
    setBusy("stop");
    const res = await addOutingStopAction({
      outingId,
      label: stopLabel,
      stopType,
      address: stopAddress || undefined,
      latitude: Number(stopLat),
      longitude: Number(stopLng),
      notes: stopNotes || undefined,
    });
    setBusy(null);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
      return;
    }
    setStopLabel("");
    setStopLat("");
    setStopLng("");
    setStopAddress("");
    setStopNotes("");
    setRoute(null);
    setFeedback({ ok: true, text: "Stop saved." });
    refreshStops();
  };

  const handleSaveStopEdit = async (e: React.FormEvent, stop: OutingStopView) => {
    e.preventDefault();
    if (busy === `edit-${stop.id}`) return;
    setFeedback(null);
    setBusy(`edit-${stop.id}`);

    const res = await updateOutingStopAction({
      stopId: stop.id,
      outingId,
      label: editLabel,
      stopType: editType,
      address: editAddress || null,
      latitude: Number(editLat),
      longitude: Number(editLng),
      notes: editNotes || null,
      sortOrder: editSortOrder.trim() === "" ? stop.sortOrder : Number(editSortOrder),
    });

    setBusy(null);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
      return;
    }

    const updatedStop: OutingStopView = {
      ...stop,
      label: res.data.label,
      stopType: res.data.stopType as OutingStopType,
      address: res.data.address,
      latitude: res.data.latitude,
      longitude: res.data.longitude,
      notes: res.data.notes,
      sortOrder: res.data.sortOrder,
    };

    const nextStops = effectiveStops
      .map((s) => (s.id === stop.id ? updatedStop : s))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    setStopOverrides((prev) => ({ ...prev, [stop.id]: updatedStop }));
    setEditingStopId(null);
    setFeedback({ ok: true, text: "Stop updated." });
    refreshStops();

    // Refresh displayed route automatically so map polyline & ETA never go stale
    if (route?.status === "ok") {
      void handleCalculateRoute(nextStops);
    }
  };

  const handleDeleteStop = async (stopId: string) => {
    if (busy === stopId) return;
    setBusy(stopId);
    const res = await deleteOutingStopAction(stopId, outingId);
    setBusy(null);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error });
      return;
    }
    const nextStops = effectiveStops.filter((s) => s.id !== stopId);
    if (editingStopId === stopId) setEditingStopId(null);
    setStopOverrides((prev) => {
      const copy = { ...prev };
      delete copy[stopId];
      return copy;
    });
    if (route?.status === "ok") {
      if (nextStops.length + (destinationLat !== null ? 1 : 0) >= 2) {
        void handleCalculateRoute(nextStops);
      } else {
        setRoute(null);
      }
    }
    refreshStops();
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

      {/* Compact Location Preview (does not force loading map JS until clicked) */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="truncate text-sm font-semibold text-ink">
                {destinationName ?? "No destination pinned yet"}
              </h2>
            </div>
            <p className="text-xs text-ink-muted">
              {destinationLat !== null && destinationLng !== null
                ? `${destinationLat.toFixed(4)}, ${destinationLng.toFixed(4)} · ${effectiveStops.length} stop(s) saved`
                : "Search below to save coordinates for weather forecasts, routes, and map pins."}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowMap((v) => !v)}>
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            {showMap ? "Hide map" : "Open interactive map"}
          </Button>
        </div>

        {showMap ? (
          <div className="mt-4 space-y-2">
            <LazyLeafletMap
              markers={markers}
              routeCoordinates={route?.status === "ok" ? route.coordinates : undefined}
              onPickLocation={(lat, lng) => {
                if (editingStopId) {
                  setEditLat(String(lat));
                  setEditLng(String(lng));
                  setFeedback({
                    ok: true,
                    text: `Picked point ${lat}, ${lng} for the stop you are editing.`,
                  });
                } else {
                  setStopLat(String(lat));
                  setStopLng(String(lng));
                  setFeedback({
                    ok: true,
                    text: `Picked point ${lat}, ${lng} for new stop form below.`,
                  });
                }
              }}
            />
            <p className="text-[11px] text-ink-muted">
              Tap anywhere on the map to pre-fill coordinates. Map tiles &amp; data{" "}
              <OsmAttributionLink />. Standard map tiles do not guarantee verified hiking trail
              status.
            </p>
          </div>
        ) : (
          <p className="mt-2.5 text-[11px] text-ink-muted">
            Interactive maps powered by Leaflet and <OsmAttributionLink />.
          </p>
        )}
      </Card>

      {/* Location Search */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Search places</CardTitle>
          <CardDescription className="text-xs">
            Powered by{" "}
            <a
              href="https://nominatim.openstreetmap.org/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-ink"
            >
              Nominatim
            </a>{" "}
            (<OsmAttributionLink /> ·{" "}
            <a
              href="https://opendatacommons.org/licenses/odbl/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-ink"
            >
              ODbL
            </a>
            ). Save a result as the destination or as a stop.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={handleSearch} className="flex gap-2">
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Triund Hill, Dharamshala…"
              minLength={2}
              required
            />
            <Button type="submit" size="sm" disabled={searching}>
              {searching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Search
            </Button>
          </form>

          {searchError ? <p className="text-xs text-destructive">{searchError}</p> : null}

          {searchResults.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {searchResults.map((r) => (
                <li
                  key={r.placeId}
                  className="flex flex-wrap items-center justify-between gap-2 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{r.name}</p>
                    <p className="truncate text-xs text-ink-muted">{r.displayName}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {canEditDestination ? (
                      <Button
                        size="sm"
                        disabled={busy === "dest"}
                        onClick={() => void handleSaveDestination(r)}
                      >
                        Set destination
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (editingStopId) {
                          setEditLabel(r.name);
                          setEditAddress(r.displayName.slice(0, 200));
                          setEditLat(r.latitude.toFixed(5));
                          setEditLng(r.longitude.toFixed(5));
                        } else {
                          setStopLabel(r.name);
                          setStopAddress(r.displayName.slice(0, 200));
                          setStopLat(r.latitude.toFixed(5));
                          setStopLng(r.longitude.toFixed(5));
                        }
                        setSearchResults([]);
                      }}
                    >
                      {editingStopId ? "Fill edit form" : "Use as stop"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {/* Travel Planning & Routing */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Navigation className="h-4 w-4 text-accent" aria-hidden="true" />
            Travel planning &amp; estimated route
          </CardTitle>
          <CardDescription className="text-xs">
            Estimated routes via{" "}
            <a
              href="https://project-osrm.org/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-ink"
            >
              OSRM
            </a>{" "}
            using <OsmAttributionLink /> (
            <a
              href="https://opendatacommons.org/licenses/odbl/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-ink"
            >
              ODbL
            </a>
            ). No live traffic, road closures, or terrain elevation.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "driving", label: "Driving", icon: Car },
                { id: "walking", label: "Walking", icon: Footprints },
                { id: "cycling", label: "Cycling", icon: Bike },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                size="sm"
                variant={travelMode === id ? "primary" : "outline"}
                onClick={() => setTravelMode(id)}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </Button>
            ))}
            <Button
              size="sm"
              variant="secondary"
              disabled={routingBusy}
              onClick={() => void handleCalculateRoute()}
            >
              {routingBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Calculate route
            </Button>
          </div>

          {route?.status === "error" ? (
            <p role="alert" className="text-xs text-destructive">
              {route.errorMessage}
            </p>
          ) : null}

          {route?.status === "ok" ? (
            <div className="space-y-3 rounded-lg border border-border bg-surface-muted/40 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="accent">Estimated · {route.mode}</Badge>
                <span className="text-sm font-bold text-ink">
                  {formatDistance(route.distanceMeters)}
                </span>
                <span className="text-sm text-ink-muted">
                  ~{formatDuration(route.durationSeconds)}
                </span>
                <span className="text-[11px] text-ink-subtle">
                  via{" "}
                  <a
                    href="https://project-osrm.org/"
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    {route.provider}
                  </a>{" "}
                  · <OsmAttributionLink />
                </span>
              </div>
              <p className="text-[11px] text-ink-muted">{route.disclaimer}</p>
              {route.steps.length > 0 ? (
                <details className="text-xs">
                  <summary className="cursor-pointer font-medium text-accent">
                    Show directions ({route.steps.length} steps)
                  </summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted">
                    {route.steps.map((s, i) => (
                      <li key={i}>
                        {s.instruction} ({formatDistance(s.distanceMeters)})
                      </li>
                    ))}
                  </ol>
                </details>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Outing Stops */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            Stops &amp; meeting points ({effectiveStops.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {effectiveStops.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {effectiveStops.map((s) => {
                const canModify = isAdmin || s.createdBy === currentUserId;
                const isEditing = editingStopId === s.id;
                return (
                  <li key={s.id} className="px-3 py-2.5">
                    {isEditing ? (
                      <form onSubmit={(e) => void handleSaveStopEdit(e, s)} className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-accent">Editing stop</span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label="Cancel editing"
                            onClick={cancelEditingStop}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-[1fr_145px_85px]">
                          <div className="space-y-1">
                            <Label htmlFor={`edit-label-${s.id}`} className="text-xs">
                              Label
                            </Label>
                            <Input
                              id={`edit-label-${s.id}`}
                              value={editLabel}
                              onChange={(e) => setEditLabel(e.target.value)}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`edit-type-${s.id}`} className="text-xs">
                              Type
                            </Label>
                            <Select
                              id={`edit-type-${s.id}`}
                              value={editType}
                              onChange={(e) => setEditType(e.target.value as OutingStopType)}
                            >
                              {Object.entries(STOP_TYPE_LABELS).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`edit-order-${s.id}`} className="text-xs">
                              Order
                            </Label>
                            <Input
                              id={`edit-order-${s.id}`}
                              type="number"
                              min={0}
                              max={1000}
                              value={editSortOrder}
                              onChange={(e) => setEditSortOrder(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                          <div className="space-y-1">
                            <Label htmlFor={`edit-lat-${s.id}`} className="text-xs">
                              Latitude
                            </Label>
                            <Input
                              id={`edit-lat-${s.id}`}
                              inputMode="decimal"
                              value={editLat}
                              onChange={(e) => setEditLat(e.target.value)}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`edit-lng-${s.id}`} className="text-xs">
                              Longitude
                            </Label>
                            <Input
                              id={`edit-lng-${s.id}`}
                              inputMode="decimal"
                              value={editLng}
                              onChange={(e) => setEditLng(e.target.value)}
                              required
                            />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleUseMyLocation}
                          >
                            Use my location
                          </Button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor={`edit-addr-${s.id}`} className="text-xs">
                              Address (optional)
                            </Label>
                            <Input
                              id={`edit-addr-${s.id}`}
                              value={editAddress}
                              maxLength={240}
                              onChange={(e) => setEditAddress(e.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`edit-notes-${s.id}`} className="text-xs">
                              Notes (optional)
                            </Label>
                            <Input
                              id={`edit-notes-${s.id}`}
                              value={editNotes}
                              maxLength={300}
                              onChange={(e) => setEditNotes(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" size="sm" disabled={busy === `edit-${s.id}`}>
                            {busy === `edit-${s.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            Save changes
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy === `edit-${s.id}`}
                            onClick={cancelEditingStop}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-ink-subtle">
                              #{s.sortOrder + 1}
                            </span>
                            <span className="text-sm font-medium text-ink">{s.label}</span>
                            <Badge variant="outline">{STOP_TYPE_LABELS[s.stopType]}</Badge>
                          </div>
                          <p className="truncate text-xs text-ink-muted">
                            {s.address ?? `${s.latitude.toFixed(4)}, ${s.longitude.toFixed(4)}`}
                          </p>
                          {s.notes ? (
                            <p className="mt-0.5 text-xs text-ink-subtle">{s.notes}</p>
                          ) : null}
                        </div>
                        {canModify ? (
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-ink-subtle hover:text-accent"
                              aria-label={`Edit ${s.label}`}
                              disabled={busy !== null}
                              onClick={() => startEditingStop(s)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-ink-subtle hover:text-destructive"
                              aria-label={`Delete ${s.label}`}
                              disabled={busy === s.id}
                              onClick={() => void handleDeleteStop(s.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-ink-muted">
              No meeting points, trailheads, or campsites added yet.
            </p>
          )}

          <form onSubmit={handleAddStop} className="space-y-3 border-t border-border pt-3">
            <div className="grid gap-2.5 sm:grid-cols-[1fr_150px]">
              <div className="space-y-1">
                <Label htmlFor="stop-label" className="text-xs">
                  Stop label
                </Label>
                <Input
                  id="stop-label"
                  value={stopLabel}
                  onChange={(e) => setStopLabel(e.target.value)}
                  placeholder="Basecamp trailhead"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="stop-type" className="text-xs">
                  Type
                </Label>
                <Select
                  id="stop-type"
                  value={stopType}
                  onChange={(e) => setStopType(e.target.value as OutingStopType)}
                >
                  {Object.entries(STOP_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="stop-lat" className="text-xs">
                  Latitude
                </Label>
                <Input
                  id="stop-lat"
                  inputMode="decimal"
                  placeholder="32.2432"
                  value={stopLat}
                  onChange={(e) => setStopLat(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="stop-lng" className="text-xs">
                  Longitude
                </Label>
                <Input
                  id="stop-lng"
                  inputMode="decimal"
                  placeholder="76.3213"
                  value={stopLng}
                  onChange={(e) => setStopLng(e.target.value)}
                  required
                />
              </div>
              <Button type="button" size="sm" variant="outline" onClick={handleUseMyLocation}>
                Use my location
              </Button>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="stop-address" className="text-xs">
                  Address (optional)
                </Label>
                <Input
                  id="stop-address"
                  value={stopAddress}
                  maxLength={240}
                  onChange={(e) => setStopAddress(e.target.value)}
                  placeholder="Near McLeodganj taxi stand"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="stop-notes" className="text-xs">
                  Notes (optional)
                </Label>
                <Input
                  id="stop-notes"
                  value={stopNotes}
                  maxLength={300}
                  onChange={(e) => setStopNotes(e.target.value)}
                  placeholder="Meet at 6:30 AM"
                />
              </div>
            </div>
            <Button type="submit" size="sm" disabled={busy === "stop"}>
              {busy === "stop" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Add stop
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
