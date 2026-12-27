import { groupCityPoints } from "./analytics/map-groups";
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

export const DEFAULT_STREET_TILE_URL =
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_STREET_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
export const DEFAULT_STREET_MAX_NATIVE_ZOOM = 17;
export const DEFAULT_STREET_MAX_ZOOM = 17;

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
    tileUrl: DEFAULT_STREET_TILE_URL,
    attribution: DEFAULT_STREET_ATTRIBUTION,
    maxNativeZoom: DEFAULT_STREET_MAX_NATIVE_ZOOM,
    maxZoom: DEFAULT_STREET_MAX_ZOOM,
    mode: "default",
  };
}

export function CoordinatePickerMap({latitude, longitude, center, cityName, onPick}: {
  latitude: number | null;
  longitude: number | null;
  center?: [number, number];
  cityName?: string;
  onPick: (lat: number, lng: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pickRef = useRef(onPick);
  const [tileError, setTileError] = useState(false);
  const {tileUrl, attribution, maxNativeZoom, maxZoom, mode} = resolveTileConfig();
  const hasGeography = Boolean(center);
  useEffect(() => { pickRef.current = onPick; }, [onPick]);

  useEffect(() => {
    if (!container.current || !center) return;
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
    map.setView(center, 13);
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
    const map = mapRef.current;
    map.setView(center, 13, {animate: false});
    const label = document.createElement("span");
    label.textContent = cityName ?? "City centre";
    const cityMarker = L.circleMarker(center, {radius: 4, interactive: false})
      .bindTooltip(label, {permanent: true, direction: "top"}).addTo(map);
    return () => { cityMarker.remove(); };
  }, [center?.[0], center?.[1], cityName, hasGeography]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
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
    if (!map.getBounds().contains(point)) map.panTo(point, {animate: false});
  }, [latitude, longitude, hasGeography]);

  if (!hasGeography) {
    return <p className="citizen-note">Select a mapped city to place an incident pin, or enter exact coordinates below.</p>;
  }
  const fallbackNotice = tileError
    ? "Street map tiles couldn’t load. Boundary view and numeric coordinate inputs remain active."
    : mode === "unattributed"
      ? "Custom map tiles need VITE_TILE_ATTRIBUTION. Boundary view and numeric coordinate inputs remain active."
      : !tileUrl
        ? "Street map tiles are turned off. Boundary view and numeric coordinate inputs remain active."
        : null;

  return <>
    <p className="citizen-note">Select the incident location near {cityName} or enter its exact coordinates below.</p>
    {fallbackNotice && <p className="citizen-note" role="status">{fallbackNotice}</p>}
    <div className="citizen-map-canvas" data-offline={!tileUrl || tileError} ref={container} aria-label="Incident coordinate picker map" />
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

function buildMarkerIcon(item: Snapshot, isSelected: boolean, showLabel: boolean) {
  const observation = displayedReading(item);
  const band = observation ? aqiBand(observation.aqi) : undefined;
  const isEstimate = item.display_kind === "estimate" || item.freshness === "cached";
  const classes = ["aqi-pin"];
  if (isSelected) classes.push("aqi-pin--selected");
  if (isEstimate && observation) classes.push("aqi-pin--estimate");
  if (!observation) classes.push("aqi-pin--unavailable");
  if (showLabel) classes.push("aqi-pin--labeled");
  const bg = observation ? band?.color ?? "#53677a" : "";
  const style = observation ? ` style="background:${bg}"` : "";
  const value = observation ? String(Math.round(observation.aqi)) : "—";
  const label = showLabel ? `<span class="aqi-pin-name">${escapeHtml(item.city.name)}</span>` : "";
  const html = `<span class="${classes.join(" ")}"${style}>${value}</span>${label}`;
  const iconSize: [number, number] = isSelected ? [46, 28] : [40, 24];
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
  fitCities = false,
}: {
  cities: Snapshot[];
  selected?: number;
  onSelect: (id: number) => void;
  overview?: boolean;
  focusProvince?: string | null;
  resetSignal?: number;
  expanded?: boolean;
  suppressPopup?: boolean;
  fitCities?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const boundaryRef = useRef<L.GeoJSON | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);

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
      wheelPxPerZoomLevel: 60,
      wheelDebounceTime: 32,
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
    const resize = new ResizeObserver(() => { map.invalidateSize({pan: true, animate: false}); });
    resize.observe(container.current);
    return () => {
      map.off("zoomend", onZoomEnd);
      resize.disconnect();

      markerLayerRef.current = null;
      boundaryRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, [hasLocations, overview, tileUrl, attribution, maxNativeZoom, maxZoom]);

  useEffect(() => {
    const layer = markerLayerRef.current;
    const map = mapRef.current;
    if (!map || !layer) return;
    const byId = new Map(cities.map(item => [item.city.id, item]));
    const points = cities.flatMap(({city}) => {
      if (city.latitude === null || city.longitude === null) return [];
      const {x, y} = map.project([city.latitude, city.longitude], zoom);
      return [{id: city.id, x, y}];
    });
    const groups = groupCityPoints(points, zoom >= map.getMaxZoom() ? 0 : 54);
    layer.clearLayers();
    for (const group of groups) {
      const multiple = group.ids.length > 1;
      const item = byId.get(group.ids[0])!;
      const isSelected = selected !== undefined && group.ids.includes(selected);
      const center = map.unproject([group.x, group.y], zoom);
      const title = multiple ? `Zoom in to explore ${group.ids.length} cities` : markerAccessibleTitle(item);
      const icon = multiple ? L.divIcon({
        className: "aqi-marker",
        html: `<span class="city-count${isSelected ? " contains-selection" : ""}">${group.ids.length}</span>`,
        iconSize: [44, 44],
      }) : buildMarkerIcon(item, isSelected, isSelected || zoom >= 8 || fitCities);
      const marker = L.marker(center, {icon, keyboard: true, title, zIndexOffset: isSelected ? 1000 : 300});
      const tip = document.createElement("span");
      tip.textContent = multiple ? title : markerTooltipText(item);
      marker.bindTooltip(tip, {direction: "top", offset: [0, -12]});
      if (!multiple && !suppressPopup) marker.bindPopup(tip.cloneNode(true) as HTMLElement);
      const activate = () => {
        if (!multiple) {
          select.current(item.city.id);
          return;
        }
        const bounds = L.latLngBounds(group.ids.map(id => {
          const city = byId.get(id)!.city;
          return L.latLng(city.latitude!, city.longitude!);
        }));
        const nextZoom = Math.min(map.getMaxZoom(), Math.max(map.getZoom() + 1,
          map.getBoundsZoom(bounds, false, L.point(90, 90))));
        map.stop();
        map.setView(bounds.getCenter(), nextZoom, {animate: !prefersReducedMotion()});
        map.getContainer().focus({preventScroll: true});
      };
      marker.on("click", activate).addTo(layer);
      const el = marker.getElement();
      el?.setAttribute("aria-label", title);
      el?.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) activate();
        }
      });
    }
  }, [cities, selected, zoom, suppressPopup, fitCities, mapVersion]);

  const scopeKey = fitCities ? cities.map(({city}) => [city.id, city.latitude, city.longitude].join(",")).join(";") : "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitCities || selected !== undefined || focusProvince) return;
    const points = citiesRef.current.flatMap(({city}) =>
      city.latitude === null || city.longitude === null ? [] : [L.latLng(city.latitude, city.longitude)]);
    if (points.length) map.fitBounds(L.latLngBounds(points), {padding: [36, 36], maxZoom: 11, animate: false});
  }, [scopeKey, fitCities, selected, focusProvince, resetSignal, mapVersion]);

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
    const targetZoom = Math.max(map.getZoom(), 10.5);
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
    if (!map || !boundary || fitCities || resetSignal <= 0) return;
    lastFlownIdRef.current = undefined;
    map.stop();
    if (prefersReducedMotion()) {
      map.fitBounds(boundary.getBounds(), {padding: [18, 20], animate: false});
    } else {
      map.flyToBounds(boundary.getBounds(), {padding: [18, 20], duration: 0.8});
    }
  }, [resetSignal, fitCities, mapVersion]);

  useEffect(() => {
    if (!mapRef.current) return;
    const frame = requestAnimationFrame(() => mapRef.current?.invalidateSize({pan: false}));
    return () => cancelAnimationFrame(frame);
  }, [expanded]);

  if (!hasLocations) return <p className="citizen-note">City locations are unavailable. Use the city list below.</p>;
  // Leaflet owns extra classes on this element. Toggle visual states via data attributes.
  const mapClass = overview ? "citizen-map-canvas coverage-map" : "citizen-map-canvas pakistan-map";
  const notice = tileError
    ? "Street map tiles couldn’t load. Pakistan boundaries and city markers remain active."
    : mode === "unattributed"
      ? "Custom map tiles need VITE_TILE_ATTRIBUTION. Using local boundary view."
      : null;
  return <>
    <p className="citizen-note map-hint">Drag to pan. Scroll, pinch or tap a city count to zoom in. Individual markers show AQI.</p>
    {notice && <p className="citizen-note" role="status">{notice}</p>}
    <div className={mapClass} data-expanded={expanded} data-offline={!tileUrl || tileError}
      ref={container} aria-label="Pakistan map of monitored city locations" />
  </>;
}
