import { useEffect, useMemo, useRef } from "react";
import type { MouseEvent } from "react";
import { epoch, timestamp } from "./api";
import type { Observation, RequestApi, Snapshot } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel, useResource } from "./citizen-data";

type DrawerRoute = "/monitor" | "/compare" | "/alerts" | "/reports";
type HistorySeries = "observed" | "hawanama" | "estimated";

const SERIES_LABELS: Record<HistorySeries, string> = {
  observed: "WAQI station",
  hawanama: "PAQI Hawanama",
  estimated: "CAMS estimate",
};

const MAX_GAP_MS = 7_200_000;

function linkClick(event: MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  go();
}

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

function DrawerSparkline({snapshot, api, revision}: {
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

export function CityDetailDrawer({
  snapshot,
  region,
  province,
  api,
  revision,
  saved,
  busy = false,
  onToggleFavorite,
  onClose,
  onNavigate,
  customActions,
}: {
  snapshot: Snapshot;
  region?: string;
  province?: string;
  api: RequestApi;
  revision: number;
  saved?: boolean;
  busy?: boolean;
  onToggleFavorite?: () => void;
  onClose: () => void;
  onNavigate?: (path: DrawerRoute, city: number) => void;
  customActions?: {label: string; href: string; onClick: () => void}[];
}) {
  const {city} = snapshot;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const target = previousFocusRef.current;
      if (target && target.isConnected) target.focus({preventScroll: true});
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus({preventScroll: true});
  }, [city.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const reading = displayedReading(snapshot);
  const severity = reading ? aqiBand(reading.aqi) : undefined;
  const estimate = reading?.source === "OPEN_METEO_CAMS";
  const geography = [region, province].filter(value => value && value !== city.name).join(" · ");
  const hasCoords = city.latitude !== null && city.longitude !== null;
  const waqiPollutants = reading && reading.source === "WAQI"
    ? ([["PM2.5", reading.pm25], ["PM10", reading.pm10], ["NO2", reading.no2], ["CO", reading.co]] as [string, number | null][])
        .filter((entry): entry is [string, number] => entry[1] !== null)
    : [];

  return <aside className="city-drawer" aria-labelledby="map-drawer-title">
    <div className="city-drawer-head">
      <div>
        <h3 id="map-drawer-title" ref={headingRef} tabIndex={-1}>{city.name}</h3>
        {geography && <p className="city-drawer-geo">{geography}</p>}
      </div>
      <button type="button" className="secondary city-drawer-close" aria-label="Close city details" onClick={onClose}>
        Close
      </button>
    </div>

    {!hasCoords && <p className="citizen-note" role="status">Map coordinates are unavailable for this city.</p>}

    {reading ? <div className="city-drawer-reading">
      <p className="city-drawer-aqi" style={{color: severity?.color ?? "var(--color-ink)"}}>
        <strong>{reading.aqi}</strong> <span>US AQI</span>
      </p>
      {severity && <p className="city-drawer-band">
        <span aria-hidden="true" style={{backgroundColor: severity.color}} />
        {severity.label}
      </p>}
      <p className="city-drawer-provenance">
        <strong>{freshnessLabel(snapshot)}</strong> · {sourceLabel(reading.source)}
      </p>
      <p className="city-drawer-time">
        {estimate ? "Model valid time" : "Observed"}{" "}
        <time dateTime={reading.recorded_at}>{timestamp(reading.recorded_at)}</time>
      </p>
      {estimate && <p className="citizen-note">CAMS area estimate (~45 km grid).</p>}
      {estimate && snapshot.observation && <p className="city-drawer-time">
        Last measured AQI {snapshot.observation.aqi} · {sourceLabel(snapshot.observation.source)} ·{" "}
        <time dateTime={snapshot.observation.recorded_at}>{timestamp(snapshot.observation.recorded_at)}</time>
      </p>}
    </div> : <p className="citizen-note">No reading available for this city.</p>}

    <section className="city-drawer-section" aria-label="24-hour trend">
      <h4>24-hour trend</h4>
      <DrawerSparkline snapshot={snapshot} api={api} revision={revision} />
    </section>

    <section className="city-drawer-section" aria-label="Pollutants">
      <h4>Pollutants</h4>
      {estimate ? (
        <p className="citizen-note">CAMS provides AQI estimates only.</p>
      ) : reading?.source === "PAQI_HAWANAMA" ? (
        <p className="city-drawer-pm">
          {reading.pm25 === null ? "PM2.5 concentration unavailable." : <><strong>{reading.pm25}</strong> µg/m³ PM2.5</>}
        </p>
      ) : waqiPollutants.length > 0 ? (
        <>
          <dl className="city-drawer-pollutants">
            {waqiPollutants.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <p className="citizen-note">WAQI pollutant sub-indices.</p>
        </>
      ) : (
        <p className="citizen-note">No pollutant breakdown reported.</p>
      )}
    </section>

    <div className="city-drawer-actions">
      {customActions ? (
        customActions.map(action => (
          <a key={action.href + action.label} href={action.href} onClick={event => linkClick(event, action.onClick)}>
            {action.label}
          </a>
        ))
      ) : (
        <>
          {saved !== undefined && onToggleFavorite && (
            <button type="button" className="secondary" disabled={busy} onClick={onToggleFavorite}>
              {busy ? "Saving…" : saved ? "Remove saved city" : "Save city"}
            </button>
          )}
          {onNavigate && (
            <>
              <a href={`/monitor?city=${city.id}`} onClick={event => linkClick(event, () => onNavigate("/monitor", city.id))}>Full analytics</a>
              <a href={`/compare?city=${city.id}`} onClick={event => linkClick(event, () => onNavigate("/compare", city.id))}>Compare</a>
              <a href={`/alerts?city=${city.id}`} onClick={event => linkClick(event, () => onNavigate("/alerts", city.id))}>Set an alert</a>
              <a href={`/reports?city=${city.id}`} onClick={event => linkClick(event, () => onNavigate("/reports", city.id))}>Report an incident</a>
            </>
          )}
        </>
      )}
    </div>
  </aside>;
}
