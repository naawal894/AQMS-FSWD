import { useEffect, useState } from "react";
import type { Observation, RequestApi, Snapshot } from "./api";
import { useResource } from "./citizen-data";
import { availableMetrics, detectStatisticalAnomaly, hourlySamples, summarizeHistory } from "./analytics/statistics";
import type { ComparableChange, HistorySeries, MetricKey } from "./analytics/statistics";
import { rangeOptions, TimeRange, SeriesPicker, formatMetricValue, seriesLabels } from "./trend-controls";
import { HistoryChart } from "./history-chart";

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
