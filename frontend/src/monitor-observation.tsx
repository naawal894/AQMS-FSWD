import { timestamp } from "./api";
import type { Snapshot } from "./api";
import { aqiBand, aqiBands, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";
import type { ComparableChange } from "./analytics/statistics";
import { CityArtwork } from "./city-artwork";
import type { CitizenNavigate } from "./citizen-routing";
import { href, navigateLink } from "./citizen-routing";

const scaleMax = 500;
const scaleTicks = [0, ...aqiBands.map(band => Math.min(band.max, scaleMax))];

function MonitorAqiScale({aqi}: {aqi: number}) {
  const marker = Math.min(scaleMax, Math.max(0, aqi));
  return <div className="monitor-scale" aria-hidden="true">
    <div className="monitor-scale-bar">
      {aqiBands.map((band, index) => <span key={band.label}
        style={{backgroundColor: band.color, flexBasis: `${(scaleTicks[index + 1] - scaleTicks[index]) / scaleMax * 100}%`}} />)}
      <i className="monitor-scale-marker" style={{left: `${marker / scaleMax * 100}%`}} />
    </div>
    <div className="monitor-scale-ticks">
      {scaleTicks.map(value => <span key={value} style={{left: `${value / scaleMax * 100}%`}}>
        {value}{value === scaleMax ? "+" : ""}
      </span>)}
    </div>
  </div>;
}

const GAUGE_ARC_LENGTH = Math.PI * 48;

function MonitorAqiGauge({aqi, color}: {aqi: number; color: string}) {
  const fraction = Math.min(scaleMax, Math.max(0, aqi)) / scaleMax;
  const dashOffset = GAUGE_ARC_LENGTH * (1 - fraction);
  const angle = Math.PI * (1 - fraction);
  const dotX = 60 + 48 * Math.cos(angle);
  const dotY = 60 - 48 * Math.sin(angle);
  return <div className="monitor-gauge" aria-hidden="true">
    <svg viewBox="0 0 120 68">
      <path d="M 12 60 A 48 48 0 0 1 108 60" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="10" strokeLinecap="round" />
      <path
        className="monitor-gauge-arc"
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={GAUGE_ARC_LENGTH}
        strokeDashoffset={dashOffset}
      />
      <circle cx={dotX} cy={dotY} r="4.5" fill="#fff" stroke="#083e32" strokeWidth="2" />
    </svg>
    {aqi > scaleMax && <span>500+ scale</span>}
  </div>;
}

function formatDelta(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function ObservationPanel({snapshot, region, province, saved, busy, comparableChange, onSave, navigate}: {
  snapshot: Snapshot; region?: string; province?: string; saved?: boolean; busy: boolean;
  comparableChange?: ComparableChange | null; onSave: () => void; navigate: CitizenNavigate;
}) {
  const {city} = snapshot;
  const reading = displayedReading(snapshot);
  const estimate = reading?.source === "OPEN_METEO_CAMS";
  const severity = reading ? aqiBand(reading.aqi) : undefined;
  const geography = [region, province].filter(value => value && value !== city.name).join(" · ");
  const sourceHref = reading?.source === "WAQI"
    ? reading.station_id ? `https://aqicn.org/station/@${encodeURIComponent(reading.station_id)}/` : "https://aqicn.org/api/"
    : estimate ? "https://open-meteo.com/en/docs/air-quality-api" : "https://hawanama-dashboard.web.app/about/";
  const gaugeColor = severity ? `color-mix(in srgb, ${severity.color} 72%, white)` : "#7cc7b5";

  return <section className="monitor-report" aria-labelledby="city-observation-title">
    <div className="monitor-report-content">
      <div className="monitor-city-identity">
        <div>
          <h2 id="city-observation-title" tabIndex={-1}>{city.name}</h2>
          {geography && <p>{geography}</p>}
        </div>
        {saved !== undefined && <button type="button" className="secondary" disabled={busy} onClick={onSave}>
          {busy ? "Saving…" : saved ? "Remove saved city" : "Save city"}
        </button>}
      </div>
      {reading ? <>
        <div className="monitor-aqi-row">
          <p className="monitor-aqi"><strong>{reading.aqi}</strong> <span>US AQI</span></p>
          <MonitorAqiGauge aqi={reading.aqi} color={gaugeColor} />
        </div>
        {severity && <p className="monitor-category">
          <span aria-hidden="true" style={{color: severity.color}} />{severity.label}
        </p>}
        {comparableChange && <p className="monitor-change">
          <span aria-hidden="true">{comparableChange.delta > 0 ? "▲" : comparableChange.delta < 0 ? "▼" : "•"}</span>
          <span>
            {comparableChange.delta > 0 ? "+" : ""}{formatDelta(comparableChange.delta)} US AQI ·{" "}
            {comparableChange.is24Hour ? "vs 24h earlier" : `vs ${comparableChange.elapsedHours}h earlier`}
          </span>
        </p>}
        <MonitorAqiScale aqi={reading.aqi} />
        <p className="monitor-provenance">
          <strong>{freshnessLabel(snapshot)}</strong> · <a href={sourceHref}>{sourceLabel(reading.source)}</a>
        </p>
        <p className="monitor-time">{estimate ? "Model valid time" : "Observed"} <time dateTime={reading.recorded_at}>
          {timestamp(reading.recorded_at)}
        </time></p>
        {estimate && <p className="monitor-time">CAMS area estimate from an approximately 45 km model grid.</p>}
        {estimate && snapshot.observation && <p className="monitor-time">
          Last measured AQI {snapshot.observation.aqi} · {sourceLabel(snapshot.observation.source)} ·{" "}
          <time dateTime={snapshot.observation.recorded_at}>{timestamp(snapshot.observation.recorded_at)}</time>
        </p>}
        {reading.fetched_at && <details className="monitor-source-detail">
          <summary>Fetch time</summary>
          <p><time dateTime={reading.fetched_at}>{timestamp(reading.fetched_at)}</time></p>
        </details>}
      </> : <p className="monitor-empty-reading">No reading available for this city.</p>}
      <div className="monitor-actions">
        {city.latitude !== null && city.longitude !== null && <a href={href("/map", city.id)}
          onClick={event => navigateLink(event, () => navigate("/map", city.id))}>View on map</a>}
        <a href={href("/compare", city.id)}
          onClick={event => navigateLink(event, () => navigate("/compare", city.id))}>Compare</a>
        <a href={href("/alerts", city.id)}
          onClick={event => navigateLink(event, () => navigate("/alerts", city.id))}>Set an alert</a>
        <a href={href("/reports", city.id)}
          onClick={event => navigateLink(event, () => navigate("/reports", city.id))}>Report an incident</a>
      </div>
    </div>
    <CityArtwork city={city} region={region} province={province} />
  </section>;
}
