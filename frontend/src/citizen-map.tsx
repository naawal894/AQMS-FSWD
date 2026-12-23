import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import type { Snapshot } from "./api";
import { timestamp } from "./api";
import { aqiBand, freshnessLabel } from "./citizen-data";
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

export default function CitizenMap({cities, selected, onSelect}: {
  cities: Snapshot[]; selected?: number; onSelect: (id: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<number, L.CircleMarker>());
  const select = useRef(onSelect);
  const [tileError, setTileError] = useState(false);
  const {tileUrl, attribution} = resolveTileConfig();
  const hasLocations = cities.some(({city}) => city.latitude !== null && city.longitude !== null);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    if (!container.current || !tileUrl || !attribution || !hasLocations) return;
    setTileError(false);
    const map = L.map(container.current, {scrollWheelZoom: false});
    const tileLayer = L.tileLayer(tileUrl, {attribution}).on("tileerror", () => setTileError(true));
    tileLayer.addTo(map);
    const locations: L.LatLngTuple[] = [];
    const rendered = new Map<number, L.CircleMarker>();
    for (const item of cities) {
      const {city, observation, freshness} = item;
      if (city.latitude === null || city.longitude === null) continue;
      const point: L.LatLngTuple = [city.latitude, city.longitude];
      locations.push(point);
      const popup = document.createElement("span");
      popup.textContent = observation
        ? `${city.name} · AQI ${observation.aqi} · ${freshnessLabel(item)} · ${timestamp(observation.recorded_at)}`
        : `${city.name} · No reading available`;
      const marker = L.circleMarker(point, {
        radius: 7, weight: 2, color: observation ? aqiBand(observation.aqi)?.color : "#49576a",
        fillOpacity: observation ? .55 : 0, dashArray: freshness === "cached" ? "3 3" : undefined,
      }).addTo(map).bindPopup(popup);
      marker.on("click", () => select.current(city.id));
      rendered.set(city.id, marker);
    }
    markers.current = rendered;
    if (locations.length === 1) map.setView(locations[0], 10);
    else map.fitBounds(locations, {padding: [24, 24], maxZoom: 9});
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(container.current);
    return () => { resize.disconnect(); markers.current = new Map(); map.remove(); };
  }, [cities, hasLocations, tileUrl, attribution]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.setRadius(id === selected ? 11 : 7);
  }, [selected, cities]);

  if (!hasLocations) return <p className="citizen-note">City locations are unavailable. Use the city list below.</p>;
  if (!tileUrl || !attribution) return <p className="citizen-note">Map tiles are unavailable. Use the city list below.</p>;
  return <>
    {tileError && <p className="citizen-note" role="status">Some map tiles couldn’t load. The city list is still available.</p>}
    <div className="citizen-map-canvas" ref={container} aria-label="Map of monitored city locations" />
  </>;
}
