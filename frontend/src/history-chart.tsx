import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { timestamp } from "./api";
import { aqiBand, aqiBands } from "./citizen-data";
import { hourlySamples, insertGapBreaks } from "./analytics/statistics";
import type { HistorySummary, MetricDefinition } from "./analytics/statistics";
import { formatMetricValue, dayTick, tick, seriesColors, DataTable } from "./trend-controls";
import type { Point } from "./trend-controls";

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

export function HistoryChart({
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
