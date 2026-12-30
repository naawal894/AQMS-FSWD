import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { PAKISTAN_BOUNDARY_ATTRIBUTION, pakistanAdminBoundaries, pakistanDisputedLines } from "./pakistan-boundary";
import type { AdminUnitProperties } from "./pakistan-boundary";
import { resolveTileConfig } from "./map-tiles";
import "leaflet/dist/leaflet.css";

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
