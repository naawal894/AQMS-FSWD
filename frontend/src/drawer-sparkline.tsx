import { useMemo } from "react";
import { epoch } from "./api";
import type { Observation, RequestApi, Snapshot } from "./api";
import { aqiBand, useResource } from "./citizen-data";

type HistorySeries = "observed" | "hawanama" | "estimated";

const SERIES_LABELS: Record<HistorySeries, string> = {
  observed: "WAQI station",
  hawanama: "PAQI Hawanama",
  estimated: "CAMS estimate",
};

const MAX_GAP_MS = 7_200_000;

function buildSparkline(points: {time: number; aqi: number}[]) {
  const width = 260;
  const height = 64;
  const padX = 8;
  const padY = 10;
  const minTime = points[0].time;
  const maxTime = points[points.length - 1].time;
  const timeSpan = maxTime - minTime;
  const values = points.map(point => point.aqi);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const valSpan = maxVal - minVal;

  const coords = points.map((point, index) => {
    const x = timeSpan > 0
      ? padX + ((point.time - minTime) / timeSpan) * (width - padX * 2)
      : points.length === 1 ? width / 2 : padX + (index / (points.length - 1)) * (width - padX * 2);
    const y = valSpan > 0
      ? height - padY - ((point.aqi - minVal) / valSpan) * (height - padY * 2)
      : height / 2;
    return {x, y, time: point.time, aqi: point.aqi};
  });

  const segments: string[] = [];
  let current: typeof coords = [];
  for (const coord of coords) {
    if (current.length > 0 && coord.time - current[current.length - 1].time > MAX_GAP_MS) {
      if (current.length > 1) {
        segments.push(current.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" "));
      }
      current = [coord];
    } else {
      current.push(coord);
    }
  }
  if (current.length > 1) {
    segments.push(current.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" "));
  }
  return {width, height, coords, segments, minVal, maxVal, latest: points[points.length - 1]};
}

export function DrawerSparkline({snapshot, api, revision}: {
  snapshot: Snapshot; api: RequestApi; revision: number;
}) {
  const series: HistorySeries = snapshot.display_kind === "estimate"
    ? "estimated"
    : snapshot.observation?.source === "PAQI_HAWANAMA" ? "hawanama" : "observed";
  const history = useResource<Observation[]>(
    api,
    `/cities/${snapshot.city.id}/history?hours=24&series=${series}`,
    revision,
  );
  const points = useMemo(() => {
    const byTime = new Map<number, number>();
    for (const row of history.data ?? []) {
      const time = epoch(row.recorded_at);
      if (Number.isFinite(time) && Number.isFinite(row.aqi)) {
        byTime.set(time, row.aqi);
      }
    }
    return Array.from(byTime.entries())
      .map(([time, aqi]) => ({time, aqi}))
      .sort((a, b) => a.time - b.time);
  }, [history.data]);

  const seriesLabel = SERIES_LABELS[series];
  if (history.loading) return <p className="citizen-note" role="status">Loading 24-hour trend…</p>;
  if (history.error) return <p className="citizen-note" role="alert">Couldn’t load 24-hour trend.</p>;
  if (points.length === 0) return <p className="citizen-note">No 24-hour {seriesLabel} history yet.</p>;

  const chart = buildSparkline(points);
  const latestBand = aqiBand(chart.latest.aqi);
  const stroke = latestBand?.color ?? "#166052";
  const summary = `24-hour ${seriesLabel} trend: ${points.length} sample${points.length === 1 ? "" : "s"}, min ${Math.round(chart.minVal)}, max ${Math.round(chart.maxVal)}, latest ${Math.round(chart.latest.aqi)} US AQI.`;

  return <div className="city-drawer-sparkline">
    <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={summary} preserveAspectRatio="none">
      {chart.segments.map((d, index) => <path key={index} d={d} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />)}
      {chart.coords.map((pt, index) => {
        const isLast = index === chart.coords.length - 1;
        return <circle key={pt.time} cx={pt.x} cy={pt.y} r={isLast ? 3.8 : 2.2} fill={isLast ? stroke : "#fff"} stroke={stroke} strokeWidth="1.5" />;
      })}
    </svg>
    <p className="city-drawer-sparkline-meta">
      <span>Min {Math.round(chart.minVal)}</span>
      <span>Max {Math.round(chart.maxVal)}</span>
      <span>{points.length} pt{points.length === 1 ? "" : "s"} · {seriesLabel}</span>
    </p>
  </div>;
}
