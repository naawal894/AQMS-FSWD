import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import type { Snapshot } from "./api";
import { timestamp } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";
import {
  PAKISTAN_BOUNDARY_ATTRIBUTION,
  pakistanAdminBoundaries,
  pakistanDisputedLines,
} from "./pakistan-boundary";
import type { AdminUnitProperties } from "./pakistan-boundary";
import "leaflet/dist/leaflet.css";

export const DEFAULT_TERRAIN_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}";
export const DEFAULT_TERRAIN_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> &mdash; Source: Esri';
export const DEFAULT_TERRAIN_MAX_NATIVE_ZOOM = 13;
export const DEFAULT_TERRAIN_MAX_ZOOM = 17;

export type TileConfig = {
  tileUrl: string | undefined;
  attribution: string | undefined;
  maxNativeZoom: number;
  maxZoom: number;
  mode: "default" | "custom" | "unattributed" | "offline";
};

export function resolveTileConfig(
  rawUrl: string | undefined = import.meta.env.VITE_TILE_URL as string | undefined,
  rawAttribution: string | undefined = import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined,
): TileConfig {
  const tileUrl = rawUrl?.trim() || undefined;
  const attribution = rawAttribution?.trim() || undefined;
  if (tileUrl && /^(off|none)$/i.test(tileUrl)) {
    return {tileUrl: undefined, attribution: undefined, maxNativeZoom: 17, maxZoom: 17, mode: "offline"};
  }
  if (tileUrl && attribution) {
    return {tileUrl, attribution, maxNativeZoom: 18, maxZoom: 18, mode: "custom"};
  }
  if (tileUrl && !attribution) {
    return {tileUrl: undefined, attribution: undefined, maxNativeZoom: 17, maxZoom: 17, mode: "unattributed"};
  }
  return {
    tileUrl: DEFAULT_TERRAIN_TILE_URL,
    attribution: DEFAULT_TERRAIN_ATTRIBUTION,
    maxNativeZoom: DEFAULT_TERRAIN_MAX_NATIVE_ZOOM,
    maxZoom: DEFAULT_TERRAIN_MAX_ZOOM,
    mode: "default",
  };
}

export function CoordinatePickerMap({latitude, longitude, center, bounds, onPick}: {
  latitude: number | null;
  longitude: number | null;
  center?: [number, number];
  bounds: [number, number][];
  onPick: (lat: number, lng: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pickRef = useRef(onPick);
  const [tileError, setTileError] = useState(false);
  const {tileUrl, attribution, maxNativeZoom, maxZoom, mode} = resolveTileConfig();
  const hasGeography = Boolean(center || bounds.length > 0);
  useEffect(() => { pickRef.current = onPick; }, [onPick]);

  useEffect(() => {
    if (!container.current || !hasGeography) return;
    setTileError(false);
    const map = L.map(container.current, {scrollWheelZoom: false});
    L.geoJSON(pakistanAdminBoundaries, {
      interactive: false,
      attribution: PAKISTAN_BOUNDARY_ATTRIBUTION,
      style: feature => {
        const administered = (feature?.properties as AdminUnitProperties | undefined)?.status === "administered";
        return {
          color: "#0f4c3f",
          weight: administered ? 1.2 : 1.1,
          dashArray: administered ? "4 3" : undefined,
          fillColor: administered ? "#2b7a68" : "#1f6d5c",
          fillOpacity: tileUrl ? 0.08 : 0.2,
        };
      },
    }).addTo(map);
    L.geoJSON(pakistanDisputedLines, {
      interactive: false,
      style: {color: "#8c4a27", weight: 1.4, dashArray: "5 4", opacity: 0.75},
    }).addTo(map);
    if (center) {
      map.setView(center, 11);
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 10);
    } else {
      map.fitBounds(bounds, {padding: [24, 24], maxZoom: 9});
    }
    if (tileUrl && attribution) {
      L.tileLayer(tileUrl, {attribution, maxNativeZoom, maxZoom, crossOrigin: true})
        .on("tileerror", () => setTileError(true))
        .on("tileload", () => setTileError(false))
        .addTo(map);
    }
    map.on("click", (event: L.LeafletMouseEvent) => {
      const lat = Number(event.latlng.lat.toFixed(5));
      const lng = Number(event.latlng.lng.toFixed(5));
      pickRef.current(lat, lng);
    });
    mapRef.current = map;
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      markerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [tileUrl, attribution, maxNativeZoom, maxZoom, hasGeography]);

  useEffect(() => {
    if (!mapRef.current || !center) return;
    mapRef.current.setView(center, 11);
  }, [center?.[0], center?.[1]]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }
    const point: L.LatLngTuple = [latitude, longitude];
    if (!markerRef.current) {
      markerRef.current = L.circleMarker(point, {
        radius: 8, weight: 2, color: "#203b5d", fillColor: "#203b5d", fillOpacity: 0.65,
      }).addTo(map);
    } else {
      markerRef.current.setLatLng(point);
    }
  }, [latitude, longitude]);

  if (!hasGeography) {
    return <p className="citizen-note">Map geography is unavailable. Enter latitude and longitude directly below.</p>;
  }
  const fallbackNotice = tileError
    ? "Terrain tiles couldn’t load. Boundary view and numeric coordinate inputs remain active."
    : mode === "unattributed"
      ? "Custom map tiles need VITE_TILE_ATTRIBUTION. Boundary view and numeric coordinate inputs remain active."
      : !tileUrl
        ? "Terrain tiles are turned off. Boundary view and numeric coordinate inputs remain active."
        : null;
  const pickerClass = !tileUrl || tileError ? "citizen-map-canvas is-offline-fallback" : "citizen-map-canvas";
  return <>
    <p className="citizen-note">Click the map to place an incident pin, or enter exact coordinates below.</p>
    {fallbackNotice && <p className="citizen-note" role="status">{fallbackNotice}</p>}
    <div className={pickerClass} ref={container} aria-label="Incident coordinate picker map" />
  </>;
}

export default function CitizenMap({cities, selected, onSelect, overview = false}: {
  cities: Snapshot[]; selected?: number; onSelect: (id: number) => void; overview?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<number, L.CircleMarker>());
  const select = useRef(onSelect);
  const [tileError, setTileError] = useState(false);
  const {tileUrl, attribution, maxNativeZoom, maxZoom, mode} = resolveTileConfig();
  const hasLocations = cities.some(({city}) => city.latitude !== null && city.longitude !== null);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    if (!container.current || !hasLocations) return;
    setTileError(false);
    const map = L.map(container.current, {scrollWheelZoom: false, zoomControl: !overview, zoomSnap: 0.25});
    if (tileUrl && attribution) {
      L.tileLayer(tileUrl, {attribution, maxNativeZoom, maxZoom, crossOrigin: true})
        .on("tileerror", () => setTileError(true))
        .on("tileload", () => setTileError(false))
        .addTo(map);
    }
    const boundary = L.geoJSON(pakistanAdminBoundaries, {
      interactive: false,
      attribution: PAKISTAN_BOUNDARY_ATTRIBUTION,
      style: feature => {
        const administered = (feature?.properties as AdminUnitProperties | undefined)?.status === "administered";
        return administered
          ? {color: "#0f4c3f", weight: 1.3, dashArray: "4 3", fillColor: "#2b7a68", fillOpacity: tileUrl ? 0.12 : 0.25}
          : {color: "#0f4c3f", weight: 1.25, fillColor: "#1f6d5c", fillOpacity: tileUrl ? 0.1 : 0.22};
      },
    });
    const disputed = L.geoJSON(pakistanDisputedLines, {
      interactive: false,
      style: {color: "#8c4a27", weight: 1.9, dashArray: "6 4", opacity: 0.9},
    });
    const fit = () => map.fitBounds(boundary.getBounds(), {padding: [18, 20], animate: false});
    fit();
    boundary.addTo(map);
    disputed.addTo(map);
    const rendered = new Map<number, L.CircleMarker>();
    for (const item of cities) {
      const {city, freshness} = item;
      const observation = displayedReading(item);
      if (city.latitude === null || city.longitude === null) continue;
      const point: L.LatLngTuple = [city.latitude, city.longitude];
      const popup = document.createElement("span");
      popup.textContent = observation
        ? `${city.name} · AQI ${Math.round(observation.aqi)} · ${freshnessLabel(item)} · ${sourceLabel(observation.source)} · ${timestamp(observation.recorded_at)}`
        : `${city.name} · No reading available`;
      const marker = L.circleMarker(point, {
        radius: 6, weight: 2, color: observation ? "#fff" : "#bccad1",
        fillColor: observation ? aqiBand(observation.aqi)?.color : "#123747",
        fillOpacity: observation ? 1 : 0.5,
        dashArray: item.display_kind === "estimate" || freshness === "cached" ? "2 3" : undefined,
      }).addTo(map).bindPopup(popup);
      marker.bindTooltip(city.name, {direction: "top", offset: [0, -6]});
      marker.on("click", () => select.current(city.id));
      rendered.set(city.id, marker);
    }
    markers.current = rendered;
    const resize = new ResizeObserver(() => { map.invalidateSize(); if (overview) fit(); });
    resize.observe(container.current);
    return () => { resize.disconnect(); markers.current = new Map(); map.remove(); };
  }, [cities, hasLocations, overview, tileUrl, attribution, maxNativeZoom, maxZoom]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.setRadius(id === selected ? 9 : 6);
  }, [selected, cities]);

  if (!hasLocations) return <p className="citizen-note">City locations are unavailable. Use the city list below.</p>;
  const mapClass = [
    "citizen-map-canvas",
    overview ? "coverage-map" : "pakistan-map",
    !tileUrl || tileError ? "is-offline-fallback" : "",
  ].filter(Boolean).join(" ");
  const notice = tileError
    ? "Terrain tiles couldn’t load. Pakistan boundaries and city markers remain active."
    : mode === "unattributed"
      ? "Custom map tiles need VITE_TILE_ATTRIBUTION. Using local boundary view."
      : null;
  return <>
    {notice && <p className="citizen-note" role="status">{notice}</p>}
    <div className={mapClass}
      ref={container} aria-label="Pakistan map of monitored city locations" />
  </>;
}
