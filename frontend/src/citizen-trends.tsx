import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { epoch, timestamp } from "./api";
import type { Observation, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands, sourceLabel, useResource } from "./citizen-data";
import {
  availableMetrics,
  compareCityHistories,
  detectStatisticalAnomaly,
  hourlySamples,
  insertGapBreaks,
  persistenceErrorReduction,
  summarizeForecast,
  summarizeHistory,
} from "./analytics/statistics";
import type { ComparableChange, HistorySeries, HistorySummary, HourlySample, MetricDefinition, MetricKey } from "./analytics/statistics";

const hourMs = 3_600_000;
const rangeOptions = [24, 72, 168, 720];
const seriesColors = ["#203b5d", "#904319", "#624684", "#236146"];
const tick = new Intl.DateTimeFormat("en-PK", {timeZone: "Asia/Karachi", month: "short", day: "numeric", hour: "numeric"});
const dayTick = new Intl.DateTimeFormat("en-PK", {timeZone: "Asia/Karachi", month: "short", day: "numeric"});
type Point = {time: number; aqi: number};
type Series = {name: string; points: Point[]; color: string};
const seriesLabels: Record<HistorySeries, string> = {
  observed: "WAQI station", hawanama: "PAQI Hawanama", estimated: "CAMS model estimate",
};

function formatMetricValue(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function rangeLabel(hours: number) {
  return hours >= 168 ? `${hours / 24} days` : `${hours} hours`;
}
type Forecast =
  | {status: "unavailable"; reason: string}
  | {
      status: "predicted"; source?: string; issued_at: string; last_observed_at: string; version: string;
      horizon_hours?: number;
      evaluation: {mae: number; rmse: number; persistence_mae?: number; outside_training_range?: boolean; measured_check?: {source: string; samples: number; mae: number} | null}; evaluation_origins: number;
      points: {forecast_for: string; predicted_aqi: number}[];
    };

function observationPoints(readings: Observation[]): Point[] {
  return readings.map(reading => ({time: epoch(reading.recorded_at), aqi: reading.aqi}))
    .filter(point => Number.isFinite(point.time) && Number.isFinite(point.aqi))
    .sort((first, second) => first.time - second.time);
}

function TimeRange({hours, onChange}: {hours: number; onChange: (hours: number) => void}) {
  return <label className="citizen-range">Time range
    <select value={hours} onChange={event => onChange(Number(event.target.value))}>
      {rangeOptions.map(option => <option key={option} value={option}>{rangeLabel(option)}</option>)}
    </select>
  </label>;
}

function DataTable({series, column}: {series: Series[]; column: string}) {
  return <details className="citizen-data-table">
    <summary>View data table</summary>
    {series.filter(item => item.points.length).map(({name, points}) => <table key={name}>
      <caption>{name}</caption>
      <thead><tr><th scope="col">Time (PKT)</th><th scope="col">{column}</th></tr></thead>
      <tbody>{points.map(({time, aqi}, index) => <tr key={time + ":" + index}>
        <td>{timestamp(new Date(time).toISOString())}</td><td>{aqi}</td>
      </tr>)}</tbody>
    </table>)}
  </details>;
}

function ObservedChart({series, window, estimated = false}: {series: Series[]; window?: [number, number]; estimated?: boolean}) {
  return <>
    <p className="citizen-note">{estimated ? "Each point is a CAMS model estimate." : "Each point is based on measured station data."} Times are in PKT.</p>
    <ul className="citizen-series-key">
      {series.map(item => <li key={item.name}><span style={{backgroundColor: item.color}} />{item.name}</li>)}
    </ul>
    <div className="citizen-chart">
      <ResponsiveContainer>
        <ScatterChart margin={{top: 8, right: 12, bottom: 6, left: 0}}>
          <CartesianGrid stroke="#d4d9df" vertical={false} />
          <XAxis dataKey="time" type="number" scale="time" domain={window ?? [(min: number) => min - hourMs / 2, (max: number) => max + hourMs / 2]}
            minTickGap={36} tick={{fontSize: 12}} tickFormatter={value => tick.format(Number(value))} />
          <YAxis dataKey="aqi" name={estimated ? "Estimated AQI" : "Observed AQI"} width={42} tick={{fontSize: 12}} />
          <Tooltip cursor={{stroke: "#788597"}} formatter={(value, name) => name === "time"
            ? [timestamp(new Date(Number(value)).toISOString()), estimated ? "Model valid time" : "Observed"] : [value, "AQI"]} />
          {series.map((item, index) => <Scatter key={item.name} name={item.name} data={item.points}
            shape={index === 1 ? "square" : index === 2 ? "triangle" : index === 3 ? "diamond" : "circle"}
            fill={item.color} isAnimationActive={false} />)}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
    <DataTable series={series} column={estimated ? "Estimated AQI" : "Observed AQI"} />
  </>;
}

function SeriesPicker({series, onChange}: {series: HistorySeries; onChange: (series: HistorySeries) => void}) {
  return <label className="citizen-range">Data source
    <select aria-label="Data source" value={series} onChange={event => onChange(event.target.value as HistorySeries)}>
      {Object.entries(seriesLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>;
}

function HistorySummaryCards({summary, metric}: {summary: HistorySummary; metric: MetricDefinition}) {
  const isAqi = metric.key === "aqi";
  const changeText = summary.change
    ? `${summary.change.delta > 0 ? "+" : ""}${formatMetricValue(summary.change.delta)} ${metric.shortUnit}`
    : "—";
  const changeMeta = summary.change
    ? summary.change.is24Hour ? "vs 24h earlier" : `vs ${summary.change.elapsedHours}h earlier`
    : "Single sampled hour";
  return <div className="history-summary-grid" role="group" aria-label="History summary statistics">
    <div className="history-stat-card">
      <span className="history-stat-label">Mean</span>
      <strong className="history-stat-value">{summary.mean !== null ? `${formatMetricValue(summary.mean)} ${metric.shortUnit}` : "—"}</strong>
      <small>{summary.count} of {summary.windowHours}h sampled ({summary.coveragePct}%)</small>
    </div>
    <div className="history-stat-card">
      <span className="history-stat-label">Range</span>
      <strong className="history-stat-value">
        {summary.min !== null && summary.max !== null
          ? `${formatMetricValue(summary.min)}–${formatMetricValue(summary.max)} ${metric.shortUnit}`
          : "—"}
      </strong>
      <small>Minimum to maximum</small>
    </div>
    <div className="history-stat-card">
      <span className="history-stat-label">Peak time</span>
      <strong className="history-stat-value history-stat-time">
        {summary.peakTime !== null ? timestamp(new Date(summary.peakTime).toISOString()) : "—"}
      </strong>
      <small>Earliest on tie (PKT)</small>
    </div>
    <div className="history-stat-card">
      <span className="history-stat-label">Change</span>
      <strong className="history-stat-value">{changeText}</strong>
      <small>{changeMeta}</small>
    </div>
    {isAqi && <div className="history-stat-card">
      <span className="history-stat-label">Above {summary.threshold} AQI</span>
      <strong className="history-stat-value">{summary.aboveThreshold} of {summary.count}</strong>
      <small>Sampled hours &gt; {summary.threshold}</small>
    </div>}
  </div>;
}

function HistoryChart({
  cityName,
  samples,
  summary,
  metric,
  hours,
  estimated,
}: {
  cityName: string;
  samples: ReturnType<typeof hourlySamples>;
  summary: HistorySummary;
  metric: MetricDefinition;
  hours: number;
  estimated: boolean;
}) {
  const chartPoints = insertGapBreaks(samples);
  const isAqi = metric.key === "aqi";
  const yMax = Math.max(isAqi ? 100 : 10, Math.ceil((summary.max ?? (isAqi ? 100 : 10)) * 1.12));
  const tickFmt = hours >= 720 ? dayTick : tick;
  const bandAreas = isAqi
    ? aqiBands.reduce<{y1: number; y2: number; color: string; label: string}[]>((acc, band, index) => {
        const y1 = index === 0 ? 0 : aqiBands[index - 1].max;
        if (y1 >= yMax) return acc;
        acc.push({y1, y2: Math.min(band.max, yMax), color: band.color, label: band.label});
        return acc;
      }, [])
    : [];
  const tablePoints: Point[] = samples.map(sample => ({time: sample.time, aqi: sample.value}));
  const columnLabel = `${metric.label} (${metric.shortUnit})`;
  return <>
    <p className="citizen-note">
      {estimated ? "Each point is a CAMS model estimate." : "Each point is based on measured station data."}{" "}
      Unit: {metric.unit}. Gaps stay disconnected. Times are in PKT.
    </p>
    {summary.coveragePct < 50 && hours >= 168 && (
      <p className="citizen-note">
        Showing {summary.count} available hourly sample{summary.count === 1 ? "" : "s"} in this {hours / 24}-day window.
      </p>
    )}
    <HistorySummaryCards summary={summary} metric={metric} />
    <div className="citizen-chart">
      <ResponsiveContainer>
        <LineChart data={chartPoints} margin={{top: 8, right: 12, bottom: 6, left: 0}}>
          <CartesianGrid stroke="#d4d9df" vertical={false} />
          {bandAreas.map(area => (
            <ReferenceArea
              key={area.label}
              y1={area.y1}
              y2={area.y2}
              fill={area.color}
              fillOpacity={0.07}
              ifOverflow="hidden"
            />
          ))}
          <XAxis
            dataKey="time"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            minTickGap={38}
            tick={{fontSize: 12}}
            tickFormatter={value => tickFmt.format(Number(value))}
          />
          <YAxis width={46} domain={[0, yMax]} tick={{fontSize: 12}} />
          <Tooltip
            labelFormatter={value => timestamp(new Date(Number(value)).toISOString())}
            formatter={(value) => {
              if (typeof value !== "number" || !Number.isFinite(value)) return ["No reading", metric.label];
              const band = isAqi ? aqiBand(value) : undefined;
              const formatted = `${formatMetricValue(value)} ${metric.shortUnit}`;
              return [band ? `${formatted} · ${band.label}` : formatted, metric.label];
            }}
          />
          <Line
            type="monotone"
            dataKey="value"
            name={columnLabel}
            stroke={seriesColors[0]}
            strokeWidth={2.2}
            dot={{r: samples.length > 60 ? 1.5 : 3}}
            activeDot={{r: 5}}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <DataTable series={[{name: cityName, points: tablePoints, color: seriesColors[0]}]} column={columnLabel} />
  </>;
}

export function CityHistory({
  city,
  api,
  revision,
  initialSeries = "observed",
  monitor = false,
  selectedMetric,
  onMetricChange,
  onAqiChangeSummary,
}: {
  city: Snapshot["city"];
  api: RequestApi;
  revision: number;
  initialSeries?: HistorySeries;
  monitor?: boolean;
  selectedMetric?: MetricKey;
  onMetricChange?: (metric: MetricKey) => void;
  onAqiChangeSummary?: (info: {cityId: number; series: HistorySeries; change: ComparableChange | null}) => void;
}) {
  const [hours, setHours] = useState(72);
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<HistorySeries>();
  const [internalMetric, setInternalMetric] = useState<MetricKey>("aqi");
  const series = source ?? initialSeries;
  const estimated = series === "estimated";
  const metricKey = selectedMetric ?? internalMetric;
  const setMetricKey = (next: MetricKey) => {
    setInternalMetric(next);
    onMetricChange?.(next);
  };
  const history = useResource<Observation[]>(api, `/cities/${city.id}/history?hours=${hours}&series=${series}`, revision + retry);
  const metrics = availableMetrics(history.data ?? [], series);
  const activeMetric = metrics.find(item => item.key === metricKey) ?? metrics[0];
  const samples = hourlySamples(history.data ?? [], activeMetric.key);
  const summary = summarizeHistory(samples, hours, 150);
  const aqiSamples = history.data ? hourlySamples(history.data, "aqi") : [];
  const aqiChange = history.data ? summarizeHistory(aqiSamples, hours, 150).change : null;
  const anomaly = history.data ? detectStatisticalAnomaly(aqiSamples) : null;

  useEffect(() => {
    if (!onAqiChangeSummary) return;
    onAqiChangeSummary({cityId: city.id, series, change: aqiChange});
  }, [onAqiChangeSummary, city.id, series, aqiChange?.delta, aqiChange?.elapsedHours, aqiChange?.is24Hour, aqiChange?.previousTime]);
  const label = estimated ? "Estimated AQI" : "Observed AQI";
  return <section className={monitor ? "monitor-history" : "citizen-panel"} aria-label={label} aria-busy={history.loading}>
    <div className="citizen-section-heading">
      <h2>{monitor ? "AQI trend" : label}</h2>
      {monitor ? <div className="monitor-ranges" role="group" aria-label="Time range">
        {rangeOptions.map(option => <button type="button" key={option} className="secondary"
          aria-label={`${option / 24} ${option === 24 ? "day" : "days"} · Last ${option} hours`} aria-pressed={hours === option} onClick={() => setHours(option)}>
          {option / 24} {option === 24 ? "day" : "days"}
        </button>)}
      </div> : <TimeRange hours={hours} onChange={setHours} />}
    </div>
    <div className="history-controls-row">
      <SeriesPicker series={series} onChange={next => { setSource(next); setMetricKey("aqi"); }} />
      {metrics.length > 1 && (
        <div className="history-metrics" role="group" aria-label="Trend metric">
          {metrics.map(item => (
            <button
              type="button"
              key={item.key}
              className="secondary"
              aria-pressed={activeMetric.key === item.key}
              onClick={() => setMetricKey(item.key)}
            >
              {item.key === "aqi" ? "AQI" : item.key === "pm25" && series === "hawanama" ? "PM2.5 (µg/m³)" : item.label}
            </button>
          ))}
        </div>
      )}
    </div>
    {history.loading && <p role="status">Loading AQI history.</p>}
    {history.error && <p role="alert">Could not load AQI history.{" "}
      <button className="secondary" onClick={() => setRetry(value => value + 1)}>Try again</button></p>}
    {history.data && (samples.length
      ? <>
          {anomaly?.status === "elevated" && (
            <p className="anomaly-insight" role="status">
              <strong>Unusual AQI rise:</strong> latest {formatMetricValue(anomaly.latest.value)} US AQI is{" "}
              {anomaly.zScore.toFixed(1)}σ above the prior 24-hour average ({formatMetricValue(anomaly.baselineMean)} ±{" "}
              {formatMetricValue(anomaly.baselineStdDev)} across {anomaly.baselineCount} sampled hours).
              Exploratory statistical note — not a health warning or automated alert.
            </p>
          )}
          <HistoryChart cityName={city.name} samples={samples} summary={summary} metric={activeMetric} hours={hours} estimated={estimated} />
        </>
      : <p className="citizen-note">No data from {seriesLabels[series]} in this time range.</p>)}
  </section>;
}

export function CityForecast({
  city,
  api,
  revision,
  headlineSource,
}: {
  city: Snapshot["city"];
  api: RequestApi;
  revision: number;
  headlineSource?: string;
}) {
  const [hours, setHours] = useState(24);
  const [retry, setRetry] = useState(0);
  const forecast = useResource<Forecast>(api, `/cities/${city.id}/forecast?hours=${hours}`, revision + retry);
  const run = forecast.data?.status === "predicted" ? forecast.data : undefined;
  const historySeries = run?.source === "PAQI_HAWANAMA"
    ? "hawanama"
    : run?.source === "OPEN_METEO_CAMS"
      ? "estimated"
      : "observed";
  const forecastSourceLabel = run?.source === "PAQI_HAWANAMA"
    ? "PAQI Hawanama"
    : run?.source === "OPEN_METEO_CAMS"
      ? "Open-Meteo CAMS"
      : "WAQI station";
  const observedHistory = useResource<Observation[]>(
    api,
    run ? `/cities/${city.id}/history?hours=48&series=${historySeries}` : null,
    revision + retry,
  );
  const points = (run?.points ?? []).map(item => ({time: epoch(item.forecast_for), predictedAqi: item.predicted_aqi}))
    .filter(item => Number.isFinite(item.time) && Number.isFinite(item.predictedAqi))
    .sort((first, second) => first.time - second.time);
  const observedSamples = observedHistory.data ? hourlySamples(observedHistory.data, "aqi") : [];
  const forecastSummary = summarizeForecast(points, value => aqiBand(value)?.label ?? "Unknown");
  const lastObservedMs = run ? epoch(run.last_observed_at) : NaN;
  const nowMs = Date.now();
  const separateSource = run && headlineSource && headlineSource !== (run.source ?? "WAQI");

  const byTime = new Map<number, {time: number; observedAqi: number | null; predictedAqi: number | null}>();
  for (const pt of insertGapBreaks(observedSamples)) {
    const row = byTime.get(pt.time) ?? {time: pt.time, observedAqi: null, predictedAqi: null};
    row.observedAqi = pt.value;
    byTime.set(pt.time, row);
  }
  points.forEach((point, index) => {
    const previous = points[index - 1];
    if (previous && point.time - previous.time > hourMs) {
      const gapTime = previous.time + hourMs;
      const gapRow = byTime.get(gapTime) ?? {time: gapTime, observedAqi: null, predictedAqi: null};
      gapRow.predictedAqi = null;
      byTime.set(gapTime, gapRow);
    }
    const row = byTime.get(point.time) ?? {time: point.time, observedAqi: null, predictedAqi: null};
    row.predictedAqi = point.predictedAqi;
    byTime.set(point.time, row);
  });
  const chartRows = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const minTime = chartRows[0]?.time ?? 0;
  const maxTime = chartRows[chartRows.length - 1]?.time ?? 0;
  const maxObserved = observedSamples.reduce((acc, s) => Math.max(acc, s.value), 0);
  const yMax = Math.max(100, Math.ceil(Math.max(maxObserved, forecastSummary.max ?? 0) * 1.12));
  const bandAreas = aqiBands.reduce<{y1: number; y2: number; color: string; label: string}[]>((acc, band, index) => {
    const y1 = index === 0 ? 0 : aqiBands[index - 1].max;
    if (y1 >= yMax) return acc;
    acc.push({y1, y2: Math.min(band.max, yMax), color: band.color, label: band.label});
    return acc;
  }, []);
  const reduction = run?.evaluation
    ? persistenceErrorReduction(run.evaluation.mae, run.evaluation.persistence_mae)
    : null;
  const tablePoints: Point[] = points.map(pt => ({time: pt.time, aqi: pt.predictedAqi}));

  return <section className="citizen-panel" aria-label="Forecast" aria-busy={forecast.loading}>
    <div className="citizen-section-heading"><h2>Forecast</h2>
      <label className="citizen-range">Horizon<select value={hours} onChange={event => setHours(Number(event.target.value))}>
        <option value={24}>24 hours</option><option value={48}>48 hours</option>
      </select></label>
    </div>
    {separateSource && (
      <p className="citizen-note">
        The current reading comes from {sourceLabel(headlineSource)}. This forecast uses {forecastSourceLabel} history.
      </p>
    )}
    {forecast.loading && <p role="status">Loading forecast…</p>}
    {forecast.error && <p role="alert">Couldn’t load the forecast.{" "}
      <button className="secondary" onClick={() => setRetry(value => value + 1)}>Try again</button></p>}
    {forecast.data?.status === "unavailable" && (
      <p className="citizen-note">
        {city.name}’s {hours}-hour forecast is unavailable. {forecast.data.reason}
        {" "}<button type="button" className="secondary" onClick={() => setRetry(value => value + 1)}>Check again</button>
      </p>
    )}
    {run && points.length === 0 && <p className="citizen-note">No forecast points are available for this horizon.</p>}
    {run && points.length > 0 && <>
      <p className="citizen-note">
        The solid line shows {forecastSourceLabel} {historySeries === "estimated" ? "estimates" : "readings"}.
        {" "}The dashed line shows the {hours}-hour Ridge forecast for {city.name}.
      </p>
      {reduction !== null && reduction < 0 && <p className="citizen-notice">
        Lower confidence · On recent evaluation windows, repeating the last reading had less error than Ridge.
      </p>}
      {(run.evaluation?.outside_training_range || points.some(p => p.predictedAqi > 500)) &&
        <p className="citizen-notice">Some predictions exceed the training range or the displayed AQI scale. Treat extremes cautiously.</p>}
      <div className="history-summary-grid forecast-summary-grid" role="group" aria-label="Forecast summary">
        <div className="history-stat-card">
          <span className="history-stat-label">Predicted peak</span>
          <strong className="history-stat-value">{forecastSummary.max !== null ? `${formatMetricValue(forecastSummary.max)} US AQI` : "—"}</strong>
          <small>{forecastSummary.peakTime !== null ? timestamp(new Date(forecastSummary.peakTime).toISOString()) : "—"}</small>
        </div>
        <div className="history-stat-card">
          <span className="history-stat-label">Points available</span>
          <strong className="history-stat-value">{points.length} of {run.horizon_hours ?? hours}</strong>
          <small>Remaining future hours</small>
        </div>
        <div className="history-stat-card">
          <span className="history-stat-label">Category changes</span>
          <strong className="history-stat-value">
            {forecastSummary.transitions.length > 0
              ? `${forecastSummary.transitions.length} transition${forecastSummary.transitions.length === 1 ? "" : "s"}`
              : forecastSummary.initialBand ?? "Steady"}
          </strong>
          <small>{forecastSummary.transitions.length > 0 ? "Across forecast horizon" : "Stays in same band"}</small>
        </div>
        <div className="history-stat-card">
          <span className="history-stat-label">Model</span>
          <strong className="history-stat-value">{run.version}</strong>
          <small>Issued {timestamp(run.issued_at)}</small>
        </div>
      </div>
      {forecastSummary.transitions.length > 0 && (
        <ul className="forecast-transitions" aria-label="Predicted category transitions">
          {forecastSummary.transitions.map(tr => (
            <li key={tr.time}>
              <time dateTime={new Date(tr.time).toISOString()}>{timestamp(new Date(tr.time).toISOString())}</time>:{" "}
              {tr.fromBand} → <strong>{tr.toBand}</strong> ({formatMetricValue(tr.predictedAqi)} AQI)
            </li>
          ))}
        </ul>
      )}
      <div className="citizen-chart">
        <ResponsiveContainer>
          <LineChart data={chartRows} margin={{top: 8, right: 12, bottom: 6, left: 0}}>
            <CartesianGrid stroke="#d4d9df" vertical={false} />
            {bandAreas.map(area => (
              <ReferenceArea key={area.label} y1={area.y1} y2={area.y2} fill={area.color} fillOpacity={0.07} ifOverflow="hidden" />
            ))}
            <XAxis dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]}
              minTickGap={36} tick={{fontSize: 12}} tickFormatter={value => tick.format(Number(value))} />
            <YAxis width={46} domain={[0, yMax]} tick={{fontSize: 12}} />
            {Number.isFinite(lastObservedMs) && lastObservedMs >= minTime && lastObservedMs <= maxTime && (
              <ReferenceLine x={lastObservedMs} stroke="#203b5d" strokeDasharray="3 3" label={{value: "Last input", position: "insideBottomRight", fontSize: 11}} />
            )}
            {nowMs >= minTime && nowMs <= maxTime && (
              <ReferenceLine x={nowMs} stroke="#904319" strokeDasharray="3 3" label={{value: "Now", position: "insideTopLeft", fontSize: 11}} />
            )}
            <Tooltip labelFormatter={value => timestamp(new Date(Number(value)).toISOString())} />
            <Line dataKey="observedAqi" name={historySeries === "estimated" ? "CAMS estimate" : `Observed ${forecastSourceLabel} AQI`} stroke="#203b5d" strokeWidth={2.2}
              dot={{r: 2}} connectNulls={false} isAnimationActive={false} />
            <Line dataKey="predictedAqi" name="Predicted AQI" stroke="#624684" strokeWidth={2.2} strokeDasharray="6 4"
              dot={{r: 2.5}} connectNulls={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataTable series={[{name: city.name, points: tablePoints, color: "#624684"}]} column="Predicted AQI" />
      <details><summary>Forecast method and evaluation</summary>
        <p>Model {run.version} · Last input {timestamp(run.last_observed_at)}</p>
        {historySeries === "estimated" && <p>Errors are measured against held-out CAMS estimates, not ground station readings.</p>}
        {run.evaluation?.measured_check && <p>Separate check against {sourceLabel(run.evaluation.measured_check.source)} ·
          {" "}{run.evaluation.measured_check.samples} matching hours · MAE {run.evaluation.measured_check.mae.toFixed(1)} AQI</p>}
        {run.evaluation && (
          <>
            <p>
              MAE {run.evaluation.mae.toFixed(1)} AQI · RMSE {run.evaluation.rmse.toFixed(1)} AQI
              {typeof run.evaluation.persistence_mae === "number" && Number.isFinite(run.evaluation.persistence_mae)
                ? <> · Persistence MAE {run.evaluation.persistence_mae.toFixed(1)} AQI</>
                : null}
              {" · "}{run.evaluation_origins} evaluation origins
            </p>
            <p className="citizen-note">
              Persistence repeats the last known observation across the horizon.
              {reduction !== null
                ? reduction >= 0
                  ? ` Model error is ${reduction.toFixed(1)}% lower than persistence.`
                  : ` Model error is ${Math.abs(reduction).toFixed(1)}% higher (worse than persistence).`
                : null}
            </p>
          </>
        )}
      </details>
    </>}
  </section>;
}

export function CityComparison({api, cityOptions, regions, initialCityId}: {
  api: RequestApi; cityOptions: Snapshot["city"][]; regions?: Region[]; initialCityId?: number;
}) {
  const [selection, setSelection] = useState<number[]>(() =>
    initialCityId !== undefined && cityOptions.some(city => city.id === initialCityId) ? [initialCityId] : []
  );
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<HistorySeries>("hawanama");
  const [hours, setHours] = useState(72);
  const [threshold, setThreshold] = useState(150);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    items: {id: number; name: string; color: string; samples: HourlySample[]}[];
    failed: string[];
    window: [number, number];
  }>();
  const key = [hours, retry, source, ...selection].join("/");
  useEffect(() => {
    if (selection.length < 2) return;
    const controller = new AbortController();
    const end = Date.now();
    const start = end - hours * hourMs;
    const selected = selection.map(id => cityOptions.find(city => city.id === id)).filter(city => city !== undefined);
    Promise.allSettled(selected.map(city => api<Observation[]>(
      `/cities/${city.id}/history?hours=${hours}&series=${source}`, {signal: controller.signal},
    ))).then(results => {
      if (controller.signal.aborted) return;
      const failed: string[] = [];
      const items: {id: number; name: string; color: string; samples: HourlySample[]}[] = [];
      results.forEach((item, index) => {
        const city = selected[index];
        const name = comparisonLabel(city, cityOptions, regions);
        if (item.status === "rejected") failed.push(name);
        else {
          const samples = hourlySamples(item.value, "aqi")
            .filter(sample => sample.time >= start && sample.time <= end);
          items.push({id: city.id, name, color: seriesColors[index], samples});
        }
      });
      setResult({key, items, failed, window: [start, end]});
    });
    return () => controller.abort();
  }, [api, cityOptions, hours, key, regions, selection, source]);

  const current = result?.key === key ? result : undefined;
  const query = search.trim().toLowerCase();
  const filteredOptions = cityOptions.filter(city => {
    if (!query) return true;
    const label = comparisonLabel(city, cityOptions, regions).toLowerCase();
    return label.includes(query);
  });

  const comparison = current ? compareCityHistories(current.items, threshold) : undefined;
  const populatedItems = current ? current.items.filter(item => item.samples.length > 0) : [];
  const mergedRows = (() => {
    const byTime = new Map<number, Record<string, number | null>>();
    for (const item of populatedItems) {
      const broken = insertGapBreaks(item.samples);
      for (const pt of broken) {
        const row = byTime.get(pt.time) ?? {time: pt.time};
        row[`c_${item.id}`] = pt.value;
        byTime.set(pt.time, row);
      }
    }
    return Array.from(byTime.values()).sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  })();
  const maxVal = populatedItems.reduce((acc, item) => Math.max(acc, ...item.samples.map(s => s.value)), 100);
  const yMax = Math.max(100, Math.ceil(maxVal * 1.12));
  const bandAreas = aqiBands.reduce<{y1: number; y2: number; color: string; label: string}[]>((acc, band, index) => {
    const y1 = index === 0 ? 0 : aqiBands[index - 1].max;
    if (y1 >= yMax) return acc;
    acc.push({y1, y2: Math.min(band.max, yMax), color: band.color, label: band.label});
    return acc;
  }, []);
  const tickFmt = hours >= 720 ? dayTick : tick;
  const cleanest = comparison && comparison.ranking.length >= 2
    ? comparison.cities.find(c => c.id === comparison.ranking[0]) : undefined;
  const highest = comparison && comparison.ranking.length >= 2
    ? comparison.cities.find(c => c.id === comparison.ranking[comparison.ranking.length - 1]) : undefined;
  const tableSeries: Series[] = populatedItems.map(item => ({
    name: item.name,
    color: item.color,
    points: item.samples.map(s => ({time: s.time, aqi: s.value})),
  }));

  return <section className="citizen-panel" aria-label="City comparison">
    <div className="citizen-section-heading">
      <h2>{source === "estimated" ? "Estimated" : "Observed"} AQI by city</h2>
      <div className="comparison-controls">
        <TimeRange hours={hours} onChange={setHours} />
        <label className="citizen-range">Threshold
          <select value={threshold} onChange={event => setThreshold(Number(event.target.value))}>
            {[100, 150, 200, 300].map(val => <option key={val} value={val}>&gt; {val} AQI</option>)}
          </select>
        </label>
      </div>
    </div>
    <SeriesPicker series={source} onChange={setSource} />
    {selection.length > 0 && <ul className="comparison-pills" aria-label="Selected cities">
      {selection.map((id, index) => {
        const city = cityOptions.find(item => item.id === id);
        if (!city) return null;
        return <li key={id}>
          <span className="comparison-dot" style={{backgroundColor: seriesColors[index]}} aria-hidden="true" />
          <span>{comparisonLabel(city, cityOptions, regions)}</span>
          <button
            type="button"
            className="comparison-pill-remove"
            aria-label={`Remove ${city.name}`}
            onClick={() => setSelection(selection.filter(val => val !== id))}
          >
            ×
          </button>
        </li>;
      })}
    </ul>}
    <details className="citizen-comparison-picker" open={selection.length < 2}>
      <summary>Choose cities ({selection.length} of 4 selected)</summary>
      <label className="comparison-search">
        <span>Filter cities</span>
        <input
          type="search" maxLength={120}
          value={search}
          placeholder="Search city name…"
          onChange={event => setSearch(event.target.value)}
        />
      </label>
      <div className="citizen-checkboxes">
        {filteredOptions.map(city => <label key={city.id}>
          <input type="checkbox" checked={selection.includes(city.id)} disabled={selection.length >= 4 && !selection.includes(city.id)}
            onChange={event => setSelection(event.target.checked ? [...selection, city.id] : selection.filter(id => id !== city.id))} />
          {" "}{comparisonLabel(city, cityOptions, regions)}
        </label>)}
        {filteredOptions.length === 0 && <p className="citizen-note">No cities match “{search}”.</p>}
      </div>
    </details>
    {selection.length < 2 && <p className="citizen-note">{cityOptions.length < 2
      ? "Your monitoring scope has fewer than two cities. Open your overview for city history."
      : "Choose two to four cities to compare."}</p>}
    {selection.length >= 2 && !current && <p role="status">Loading observations…</p>}
    {current?.failed.length ? <p role="alert">Couldn’t load {current.failed.join(", ")}.{" "}
      <button className="secondary" onClick={() => setRetry(value => value + 1)}>Try again</button>
    </p> : null}
    {current?.items.filter(item => item.samples.length === 0).map(item =>
      <p className="citizen-note" key={item.id}>No {seriesLabels[source]} data for {item.name} in this time range.</p>)}
    {comparison && current && current.items.length > 0 && <>
      <p className="citizen-note comparison-overlap" role="status">
        {comparison.commonBuckets.length > 0
          ? <>Comparing <strong>{comparison.commonBuckets.length}</strong> intersecting hourly bucket{comparison.commonBuckets.length === 1 ? "" : "s"} from {seriesLabels[source]}.{cleanest && highest ? <> Lowest common mean: <strong>{cleanest.name}</strong> ({formatMetricValue(cleanest.mean!)} AQI). Highest: <strong>{highest.name}</strong> ({formatMetricValue(highest.mean!)} AQI).</> : null}</>
          : "No overlapping hourly timestamps in this window — common-window averages and rankings are omitted."}
      </p>
      <div className="comparison-table-wrap">
        <table className="comparison-table">
          <caption>Synchronized city comparison ({seriesLabels[source]}, threshold &gt; {threshold} AQI)</caption>
          <thead>
            <tr>
              <th scope="col">City</th>
              <th scope="col">Latest (PKT)</th>
              <th scope="col">Common mean</th>
              <th scope="col">Common min–max</th>
              <th scope="col">&gt; {threshold} AQI</th>
              <th scope="col">Common change</th>
              <th scope="col">Samples</th>
            </tr>
          </thead>
          <tbody>
            {comparison.cities.map(city => <tr key={city.id}>
              <th scope="row">
                <span className="comparison-dot" style={{backgroundColor: city.color}} aria-hidden="true" />
                {city.name}
              </th>
              <td>
                {city.latest
                  ? <><strong>{formatMetricValue(city.latest.value)}</strong><br /><small>{timestamp(new Date(city.latest.time).toISOString())}</small></>
                  : "—"}
              </td>
              <td>{city.mean !== null ? `${formatMetricValue(city.mean)} AQI` : "—"}</td>
              <td>{city.min !== null && city.max !== null ? `${formatMetricValue(city.min)}–${formatMetricValue(city.max)}` : "—"}</td>
              <td>{city.aboveThreshold !== null ? `${city.aboveThreshold} of ${city.overlapCount}` : "—"}</td>
              <td>
                {city.change
                  ? `${city.change.delta > 0 ? "+" : ""}${formatMetricValue(city.change.delta)} (${city.change.is24Hour ? "24h" : `${city.change.elapsedHours}h`})`
                  : "—"}
              </td>
              <td>{city.totalSamples}h ({city.overlapCount} shared)</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </>}
    {populatedItems.length > 0 && current && <>
      <p className="citizen-note">
        {source === "estimated" ? "Each point is a CAMS model estimate." : "Each point is based on measured station data."}{" "}
        Gaps stay disconnected. Times are in PKT.
      </p>
      <ul className="citizen-series-key">
        {populatedItems.map(item => <li key={item.id}><span style={{backgroundColor: item.color}} />{item.name}</li>)}
      </ul>
      <div className="citizen-chart">
        <ResponsiveContainer>
          <LineChart data={mergedRows} margin={{top: 8, right: 12, bottom: 6, left: 0}}>
            <CartesianGrid stroke="#d4d9df" vertical={false} />
            {bandAreas.map(area => (
              <ReferenceArea key={area.label} y1={area.y1} y2={area.y2} fill={area.color} fillOpacity={0.07} ifOverflow="hidden" />
            ))}
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={current.window}
              minTickGap={38}
              tick={{fontSize: 12}}
              tickFormatter={value => tickFmt.format(Number(value))}
            />
            <YAxis width={46} domain={[0, yMax]} tick={{fontSize: 12}} />
            <Tooltip
              labelFormatter={value => timestamp(new Date(Number(value)).toISOString())}
              formatter={(value, name) => {
                if (typeof value !== "number" || !Number.isFinite(value)) return ["No reading", name];
                const band = aqiBand(value);
                return [band ? `${formatMetricValue(value)} US AQI · ${band.label}` : `${formatMetricValue(value)} US AQI`, name];
              }}
            />
            {populatedItems.map(item => (
              <Line
                key={item.id}
                type="monotone"
                dataKey={`c_${item.id}`}
                name={item.name}
                stroke={item.color}
                strokeWidth={2.2}
                dot={{r: item.samples.length > 60 ? 1.5 : 3}}
                activeDot={{r: 5}}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataTable series={tableSeries} column={source === "estimated" ? "Estimated AQI" : "Observed AQI"} />
    </>}
  </section>;
}

function comparisonLabel(city: Snapshot["city"], choices: Snapshot["city"][], regions?: Region[]) {
  if (!choices.some(other => other.id !== city.id && other.name === city.name)) return city.name;
  const region = regions?.find(item => item.id === city.region_id);
  return `${city.name} · ${region?.name ?? "City #" + city.id}`;
}
