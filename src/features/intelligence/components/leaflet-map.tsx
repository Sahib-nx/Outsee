"use client";

import * as React from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface MapMarkerPoint {
  id: string;
  label: string;
  sublabel?: string;
  latitude: number;
  longitude: number;
  color?: string;
}

interface LeafletMapProps {
  markers: MapMarkerPoint[];
  routeCoordinates?: [number, number][];
  onPickLocation?: (lat: number, lng: number) => void;
  className?: string;
}

function createPinIcon(label: string, color = "#1f5c45") {
  const safeLabel = label.replace(/[<>&"']/g, "").slice(0, 22);
  return L.divIcon({
    className: "outsee-map-pin",
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
      <span style="background:${color};color:#fff;font-size:11px;font-weight:600;padding:2px 6px;border-radius:6px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.28);margin-bottom:2px;">${safeLabel}</span>
      <span style="width:12px;height:12px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.35);"></span>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function LeafletMap({
  markers,
  routeCoordinates,
  onPickLocation,
  className = "h-[340px] w-full",
}: LeafletMapProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<L.Map | null>(null);
  const layerGroupRef = React.useRef<L.LayerGroup | null>(null);
  const pickHandlerRef = React.useRef(onPickLocation);
  React.useEffect(() => {
    pickHandlerRef.current = onPickLocation;
  }, [onPickLocation]);

  React.useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = markers[0]
      ? [markers[0].latitude, markers[0].longitude]
      : [20.5937, 78.9629];
    const initialZoom = markers.length > 0 ? 11 : 4;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    const tileUrl =
      process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

    L.tileLayer(tileUrl, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (pickHandlerRef.current) {
        pickHandlerRef.current(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
      }
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // Initialize map once; markers/routes update in the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: [number, number][] = [];

    for (const m of markers) {
      if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
      const latLng: [number, number] = [m.latitude, m.longitude];
      boundsPoints.push(latLng);
      const marker = L.marker(latLng, { icon: createPinIcon(m.label, m.color) });
      if (m.sublabel) {
        const popupEl = document.createElement("div");
        const titleEl = document.createElement("strong");
        titleEl.textContent = m.label;
        const brEl = document.createElement("br");
        const subEl = document.createElement("span");
        subEl.textContent = m.sublabel;
        popupEl.append(titleEl, brEl, subEl);
        marker.bindPopup(popupEl);
      }
      marker.addTo(group);
    }

    if (routeCoordinates && routeCoordinates.length >= 2) {
      L.polyline(routeCoordinates, {
        color: "#1f5c45",
        weight: 4,
        opacity: 0.85,
      }).addTo(group);
      boundsPoints.push(...routeCoordinates);
    }

    if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0]!, 12, { animate: false });
    } else if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [36, 36],
        maxZoom: 14,
        animate: false,
      });
    }
  }, [markers, routeCoordinates]);

  return (
    <div
      ref={containerRef}
      className={`overflow-hidden rounded-xl border border-border bg-surface-muted ${className}`}
      aria-label="Interactive outing map. Use arrow keys to pan and plus or minus buttons to zoom."
    />
  );
}
