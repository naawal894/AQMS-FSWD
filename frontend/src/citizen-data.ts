import { useEffect, useState } from "react";
import type { RequestApi, Snapshot } from "./api";

export function useResource<T>(api: RequestApi, path: string | null, revision = 0) {
  const [result, setResult] = useState<{path: string; revision: number; data?: T; error?: true}>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, {signal: controller.signal}).then(data => {
      if (!controller.signal.aborted) setResult({path, revision, data});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({path, revision, error: true});
    });
    return () => controller.abort();
  }, [api, path, revision]);
  const current = path && result?.path === path && result.revision === revision ? result : undefined;
  return {data: current?.data, error: current?.error, loading: Boolean(path && !current)};
}

// WAQI reports the US EPA index scale. These are category boundaries, not station data.
// https://aqicn.org/scale/
export const aqiBands = [
  {max: 50, label: "Good", color: "#287449"},
  {max: 100, label: "Moderate", color: "#796008"},
  {max: 150, label: "Unhealthy for sensitive groups", color: "#9b4a10"},
  {max: 200, label: "Unhealthy", color: "#ae293a"},
  {max: 300, label: "Very unhealthy", color: "#624684"},
  {max: Infinity, label: "Hazardous", color: "#762441"},
];

export function aqiBand(value: number) {
  return aqiBands.find(band => value <= band.max);
}

export function freshnessLabel(snapshot: Snapshot) {
  if (snapshot.display_kind === "estimate") return "Model estimate";
  if (!snapshot.observation) return "No reading available";
  if (snapshot.freshness === "recent") return "Measured";
  if (snapshot.freshness === "cached") return "Last measured";
  return "Freshness unavailable";
}

export function displayedReading(snapshot: Snapshot) {
  return (snapshot.display_kind === "estimate" ? snapshot.estimate : snapshot.observation) ?? null;
}

export function sourceLabel(source: string) {
  if (source === "PAQI_HAWANAMA") return "PAQI Hawanama";
  if (source === "OPEN_METEO_CAMS") return "Open-Meteo / CAMS";
  if (source === "WAQI") return "WAQI";
  return source;
}
