import { useEffect, useState } from "react";
import { ApiError, type RequestApi, type Snapshot } from "./api";

export function useMonitoringRefresh(active: boolean) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    let lastAttempt = Date.now();
    const refresh = () => {
      if (document.hidden || Date.now() - lastAttempt < 60_000) return;
      lastAttempt = Date.now();
      setRevision(value => value + 1);
    };
    const timer = window.setInterval(refresh, 300_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [active]);
  return [revision, setRevision] as const;
}

export function useResource<T>(api: RequestApi, path: string | null, revision = 0) {
  type Result = {api: RequestApi; path: string; revision: number; data?: T; updated?: number; error?: boolean};
  const [result, setResult] = useState<Result>();
  const keep = path === "/admin/operations" || path === "/cities" || path === "/regions" || path === "/provinces";
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, {signal: controller.signal}).then(data => {
      if (!controller.signal.aborted) setResult({api, path, revision, data, updated: Date.now()});
    }).catch(error => {
      if (controller.signal.aborted) return;
      const retryable = !(error instanceof ApiError) || error.status >= 500;
      setResult(old => keep && retryable && old?.api === api && old.path === path && old.data !== undefined
        ? {...old, revision, error: true} : {api, path, revision, error: true});
    });
    return () => controller.abort();
  }, [api, path, revision, keep]);
  const same = result?.api === api && result.path === path ? result : undefined;
  const pending = Boolean(path && same?.revision !== revision);
  const current = !pending || keep ? same : undefined;
  return {data: current?.data, updated: current?.updated, refreshing: pending,
    stale: current?.error && current.data !== undefined,
    error: !pending && current?.error && current.data === undefined,
    loading: pending && current?.data === undefined};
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
