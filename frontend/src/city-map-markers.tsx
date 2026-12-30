import L from "leaflet";
import type { Snapshot } from "./api";
import { timestamp } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function markerTooltipText(item: Snapshot) {
  const observation = displayedReading(item);
  return observation
    ? `${item.city.name} · AQI ${Math.round(observation.aqi)} · ${freshnessLabel(item)} · ${sourceLabel(observation.source)} · ${timestamp(observation.recorded_at)}`
    : `${item.city.name} · No reading available`;
}

export function markerAccessibleTitle(item: Snapshot) {
  const observation = displayedReading(item);
  return observation
    ? `${item.city.name}, AQI ${Math.round(observation.aqi)}, ${freshnessLabel(item)}`
    : `${item.city.name}, No reading available`;
}

export function buildMarkerIcon(item: Snapshot, isSelected: boolean, showLabel: boolean) {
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
