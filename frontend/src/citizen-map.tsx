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

function normalizeAdminKey(value: string) {
  return value.trim().toLowerCase().replaceAll("&", "and").replace(/\s+/g, " ");
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function markerTooltipText(item: Snapshot) {
  const observation = displayedReading(item);
  return observation
    ? `${item.city.name} · AQI ${Math.round(observation.aqi)} · ${freshnessLabel(item)} · ${sourceLabel(observation.source)} · ${timestamp(observation.recorded_at)}`
    : `${item.city.name} · No reading available`;
}

function markerAccessibleTitle(item: Snapshot) {
  const observation = displayedReading(item);
  return observation
    ? `${item.city.name}, AQI ${Math.round(observation.aqi)}, ${freshnessLabel(item)}`
    : `${item.city.name}, No reading available`;
}

function computeFullBadgeIds(cities: Snapshot[], selected: number | undefined, zoom: number) {
  const full = new Set<number>();
  if (selected !== undefined) full.add(selected);
  if (zoom >= 10.5) {
    for (const item of cities) {
      if (item.city.latitude !== null && item.city.longitude !== null) full.add(item.city.id);
    }
    return full;
  }
  const cellSize = zoom < 6.2 ? 1.05 : zoom < 7.2 ? 0.55 : zoom < 8.5 ? 0.25 : 0.14;
  const occupied = new Set<string>();
  const ranked = cities
    .filter(({city}) => city.latitude !== null && city.longitude !== null)
    .slice()
    .sort((a, b) => {
      const aSel = Number(a.city.id === selected);
      const bSel = Number(b.city.id === selected);
      if (aSel !== bSel) return bSel - aSel;
      const aMeas = Number(a.display_kind !== "estimate" && Boolean(a.observation));
      const bMeas = Number(b.display_kind !== "estimate" && Boolean(b.observation));
      if (aMeas !== bMeas) return bMeas - aMeas;
      const aAqi = displayedReading(a)?.aqi ?? -1;
      const bAqi = displayedReading(b)?.aqi ?? -1;
      if (aAqi !== bAqi) return bAqi - aAqi;
      return a.city.name.localeCompare(b.city.name);
    });
  for (const item of ranked) {
    const lat = item.city.latitude!;
    const lng = item.city.longitude!;
    const cellKey = `${Math.floor(lat / cellSize)}:${Math.floor(lng / cellSize)}`;
    if (!occupied.has(cellKey)) {
      occupied.add(cellKey);
      full.add(item.city.id);
    }
  }
  return full;
}

function buildMarkerIcon(item: Snapshot, isSelected: boolean, isFull: boolean, showLabel: boolean) {
  const observation = displayedReading(item);
  const band = observation ? aqiBand(observation.aqi) : undefined;
  const isEstimate = item.display_kind === "estimate" || item.freshness === "cached";
  const classes = ["aqi-pin"];
  if (!isFull) classes.push("aqi-pin--dot");
  if (isSelected) classes.push("aqi-pin--selected");
  if (isEstimate && observation) classes.push("aqi-pin--estimate");
  if (!observation) classes.push("aqi-pin--unavailable");
  if (showLabel && isFull) classes.push("aqi-pin--labeled");
  const bg = observation ? band?.color ?? "#53677a" : "";
  const style = observation ? ` style="background:${bg}"` : "";
  const value = isFull ? (observation ? String(Math.round(observation.aqi)) : "—") : "";
  const label = showLabel && isFull ? `<span class="aqi-pin-name">${escapeHtml(item.city.name)}</span>` : "";
  const html = `<span class="${classes.join(" ")}"${style}>${value}</span>${label}`;
  const iconSize: [number, number] = isFull ? (isSelected ? [46, 28] : [40, 24]) : [24, 24];
  return L.divIcon({
    className: "aqi-marker",
    html,
    iconSize,
    iconAnchor: [iconSize[0] / 2, iconSize[1] / 2],
  });
}

export default function CitizenMap({
  cities,
  selected,
  onSelect,
  overview = false,
  focusProvince = null,
  resetSignal = 0,
  expanded = false,
  suppressPopup = false,
}: {
  cities: Snapshot[];
  selected?: number;
  onSelect: (id: number) => void;
  overview?: boolean;
  focusProvince?: string | null;
  resetSignal?: number;
  expanded?: boolean;
  suppressPopup?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const boundaryRef = useRef<L.GeoJSON | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef(new Map<number, L.Marker>());
  const citiesRef = useRef(cities);
  const lastFlownIdRef = useRef<number | undefined>(undefined);
  const select = useRef(onSelect);
  const [tileError, setTileError] = useState(false);
  const [zoom, setZoom] = useState(5.5);
  const [mapVersion, setMapVersion] = useState(0);
  const {tileUrl, attribution, maxNativeZoom, maxZoom, mode} = resolveTileConfig();
  const hasLocations = cities.some(({city}) => city.latitude !== null && city.longitude !== null);

  useEffect(() => { select.current = onSelect; }, [onSelect]);
  useEffect(() => { citiesRef.current = cities; }, [cities]);

  useEffect(() => {
    if (!container.current || !hasLocations) return;
    setTileError(false);
    const map = L.map(container.current, {
      scrollWheelZoom: !overview,
      doubleClickZoom: true,
      dragging: true,
      touchZoom: true,
      boxZoom: true,
      zoomControl: !overview,
      minZoom: 4,
      maxZoom: 17,
      zoomSnap: 0.25,
      zoomDelta: 0.75,
      wheelPxPerZoomLevel: 80,
    });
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
    map.fitBounds(boundary.getBounds(), {padding: [18, 20], animate: false});
    boundary.addTo(map);
    disputed.addTo(map);
    const markerLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    boundaryRef.current = boundary;
    markerLayerRef.current = markerLayer;
    setZoom(map.getZoom());
    setMapVersion(value => value + 1);
    const onZoomEnd = () => setZoom(map.getZoom());
    map.on("zoomend", onZoomEnd);
    const resize = new ResizeObserver(() => { map.invalidateSize({pan: false}); });
    resize.observe(container.current);
    return () => {
      map.off("zoomend", onZoomEnd);
      resize.disconnect();
      markersRef.current = new Map();
      markerLayerRef.current = null;
      boundaryRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [hasLocations, overview, tileUrl, attribution, maxNativeZoom, maxZoom]);

  useEffect(() => {
    const markerLayer = markerLayerRef.current;
    if (!markerLayer) return;
    const activeIds = new Set<number>();
    const fullBadgeIds = computeFullBadgeIds(cities, selected, zoom);
    const markers = markersRef.current;

    for (const item of cities) {
      const {city} = item;
      if (city.latitude === null || city.longitude === null) continue;
      activeIds.add(city.id);
      const point: L.LatLngTuple = [city.latitude, city.longitude];
      const isSelected = city.id === selected;
      const isFull = fullBadgeIds.has(city.id);
      const showLabel = zoom >= 8.5 || isSelected;
      const icon = buildMarkerIcon(item, isSelected, isFull, showLabel);
      const tooltipText = markerTooltipText(item);
      const titleText = markerAccessibleTitle(item);
      const zIndexOffset = isSelected ? 1000 : isFull ? 300 : 100;

      let marker = markers.get(city.id);
      if (!marker) {
        marker = L.marker(point, {icon, keyboard: true, title: titleText, zIndexOffset});
        marker.bindTooltip(tooltipText, {direction: "top", offset: [0, -10]});
        marker.on("click", () => select.current(city.id));
        marker.addTo(markerLayer);
        markers.set(city.id, marker);
      } else {
        marker.setLatLng(point);
        marker.setIcon(icon);
        marker.setZIndexOffset(zIndexOffset);
        marker.setTooltipContent(tooltipText);
        const el = marker.getElement();
        if (el) {
          el.setAttribute("title", titleText);
          el.setAttribute("aria-label", titleText);
        }
      }
      if (suppressPopup) {
        if (marker.getPopup()) marker.unbindPopup();
      } else {
        const popup = document.createElement("span");
        popup.textContent = tooltipText;
        if (marker.getPopup()) {
          marker.setPopupContent(popup);
        } else {
          marker.bindPopup(popup);
        }
      }
    }

    for (const [id, marker] of markers) {
      if (!activeIds.has(id)) {
        markerLayer.removeLayer(marker);
        markers.delete(id);
      }
    }
  }, [cities, selected, zoom, suppressPopup, mapVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (selected === undefined) {
      lastFlownIdRef.current = undefined;
      return;
    }
    if (selected === lastFlownIdRef.current) return;
    const item = citiesRef.current.find(({city}) => city.id === selected);
    if (!item || item.city.latitude === null || item.city.longitude === null) return;
    const target: L.LatLngTuple = [item.city.latitude, item.city.longitude];
    const targetZoom = Math.min(10.5, Math.max(map.getZoom(), 8.5));
    lastFlownIdRef.current = selected;
    map.stop();
    if (prefersReducedMotion()) {
      map.setView(target, targetZoom, {animate: false});
    } else {
      map.flyTo(target, targetZoom, {duration: 0.85, easeLinearity: 0.25});
    }
  }, [selected, mapVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusProvince) return;
    const key = normalizeAdminKey(focusProvince);
    const feature = pakistanAdminBoundaries.features.find(
      item => normalizeAdminKey(item.properties.name) === key || item.properties.iso === focusProvince
    );
    if (!feature) return;
    const bounds = L.geoJSON(feature).getBounds();
    if (!bounds.isValid()) return;
    map.stop();
    if (prefersReducedMotion()) {
      map.fitBounds(bounds, {padding: [24, 24], maxZoom: 9, animate: false});
    } else {
      map.flyToBounds(bounds, {padding: [24, 24], maxZoom: 9, duration: 0.8});
    }
  }, [focusProvince, mapVersion]);

  useEffect(() => {
    const map = mapRef.current;
    const boundary = boundaryRef.current;
    if (!map || !boundary || resetSignal <= 0) return;
    lastFlownIdRef.current = undefined;
    map.stop();
    if (prefersReducedMotion()) {
      map.fitBounds(boundary.getBounds(), {padding: [18, 20], animate: false});
    } else {
      map.flyToBounds(boundary.getBounds(), {padding: [18, 20], duration: 0.8});
    }
  }, [resetSignal, mapVersion]);

  useEffect(() => {
    if (!mapRef.current) return;
    const frame = requestAnimationFrame(() => mapRef.current?.invalidateSize({pan: false}));
    return () => cancelAnimationFrame(frame);
  }, [expanded]);

  if (!hasLocations) return <p className="citizen-note">City locations are unavailable. Use the city list below.</p>;
  const mapClass = [
    "citizen-map-canvas",
    overview ? "coverage-map" : "pakistan-map",
    expanded ? "is-expanded" : "",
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
