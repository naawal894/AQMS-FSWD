import { useEffect, useRef } from "react";
import type { MouseEvent } from "react";
import { timestamp } from "./api";
import type { RequestApi, Snapshot } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";
import { DrawerSparkline } from "./drawer-sparkline";

type DrawerRoute = "/monitor" | "/compare" | "/alerts" | "/reports";

function linkClick(event: MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  go();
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
