import { useState } from "react";
import {
  CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { epoch, timestamp } from "./api";
import type { Observation, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands, sourceLabel, useResource } from "./citizen-data";
import { hourlySamples, insertGapBreaks, persistenceErrorReduction, summarizeForecast } from "./analytics/statistics";
import { hourMs, formatMetricValue, tick, DataTable } from "./trend-controls";
import type { Point } from "./trend-controls";

type Forecast =
  | {status: "unavailable"; reason: string}
  | {
      status: "predicted"; source?: string; issued_at: string; last_observed_at: string; version: string;
      horizon_hours?: number;
      evaluation: {mae: number; rmse: number; persistence_mae?: number; outside_training_range?: boolean; measured_check?: {source: string; samples: number; mae: number} | null}; evaluation_origins: number;
      points: {forecast_for: string; predicted_aqi: number}[];
    };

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
