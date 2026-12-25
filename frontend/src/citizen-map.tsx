import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import type { Snapshot } from "./api";
import { timestamp } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";
import { pakistanBoundary } from "./pakistan-boundary";
import "leaflet/dist/leaflet.css";

export function resolveTileConfig() {
  const tileUrl = (import.meta.env.VITE_TILE_URL as string | undefined)?.trim() || undefined;
  const attribution = (import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined)?.trim() || undefined;
  return {tileUrl, attribution};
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
  const {tileUrl, attribution} = resolveTileConfig();
  const hasGeography = Boolean(center || bounds.length > 0);
  useEffect(() => { pickRef.current = onPick; }, [onPick]);

  useEffect(() => {
    if (!container.current || !tileUrl || !attribution || !hasGeography) return;
    setTileError(false);
    const map = L.map(container.current, {scrollWheelZoom: false});
    if (center) {
      map.setView(center, 11);
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 10);
    } else {
      map.fitBounds(bounds, {padding: [24, 24], maxZoom: 9});
    }
    L.tileLayer(tileUrl, {attribution}).on("tileerror", () => setTileError(true)).addTo(map);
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
  }, [tileUrl, attribution, hasGeography]);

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

  if (!tileUrl || !attribution || !hasGeography) {
    return <p className="citizen-note">Map tiles are unavailable. Enter latitude and longitude directly below.</p>;
  }
  return <>
    <p className="citizen-note">Click the map to place an incident pin, or enter exact coordinates below.</p>
    {tileError && <p className="citizen-note" role="status">Map tiles couldn’t load. Numeric coordinate inputs remain active.</p>}
    <div className="citizen-map-canvas" ref={container} aria-label="Incident coordinate picker map" />
  </>;
}

export default function CitizenMap({cities, selected, onSelect, overview = false}: {
  cities: Snapshot[]; selected?: number; onSelect: (id: number) => void; overview?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<number, L.CircleMarker>());
  const select = useRef(onSelect);
  const [tileError, setTileError] = useState(false);
  const {tileUrl, attribution} = resolveTileConfig();
  const hasLocations = cities.some(({city}) => city.latitude !== null && city.longitude !== null);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    if (!container.current || !hasLocations) return;
    setTileError(false);
    const map = L.map(container.current, {scrollWheelZoom: false, zoomControl: !overview, zoomSnap: 0.25});
    if (!overview && tileUrl && attribution) {
      L.tileLayer(tileUrl, {attribution}).on("tileerror", () => setTileError(true)).addTo(map);
    }
    const boundary = L.geoJSON(pakistanBoundary, {
      interactive: false, attribution: "Natural Earth",
      style: {color: "#3b947f", weight: 1.5, fillColor: "#2c7c6c", fillOpacity: 0.34},
    });
    const fit = () => map.fitBounds(boundary.getBounds(), {padding: [18, 20], animate: false});
    fit();
    boundary.addTo(map);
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
  }, [cities, hasLocations, overview, tileUrl, attribution]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.setRadius(id === selected ? 9 : 6);
  }, [selected, cities]);

  if (!hasLocations) return <p className="citizen-note">City locations are unavailable. Use the city list below.</p>;
  return <>
    {tileError && <p className="citizen-note" role="status">Background tiles couldn’t load. City markers and the Pakistan outline are available.</p>}
    <div className={overview ? "citizen-map-canvas coverage-map" : "citizen-map-canvas pakistan-map"}
      ref={container} aria-label="Pakistan map of monitored city locations" />
  </>;
}
