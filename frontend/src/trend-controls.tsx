import { timestamp } from "./api";
import type { HistorySeries } from "./analytics/statistics";

export const hourMs = 3_600_000;
export const rangeOptions = [24, 72, 168, 720];
export const seriesColors = ["#203b5d", "#904319", "#624684", "#236146"];
export const tick = new Intl.DateTimeFormat("en-PK", {timeZone: "Asia/Karachi", month: "short", day: "numeric", hour: "numeric"});
export const dayTick = new Intl.DateTimeFormat("en-PK", {timeZone: "Asia/Karachi", month: "short", day: "numeric"});
export type Point = {time: number; aqi: number};
export type Series = {name: string; points: Point[]; color: string};
export const seriesLabels: Record<HistorySeries, string> = {
  observed: "WAQI station", hawanama: "PAQI Hawanama", estimated: "CAMS model estimate",
};

export function formatMetricValue(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function rangeLabel(hours: number) {
  return hours >= 168 ? `${hours / 24} days` : `${hours} hours`;
}

export function TimeRange({hours, onChange}: {hours: number; onChange: (hours: number) => void}) {
  return <label className="citizen-range">Time range
    <select value={hours} onChange={event => onChange(Number(event.target.value))}>
      {rangeOptions.map(option => <option key={option} value={option}>{rangeLabel(option)}</option>)}
    </select>
  </label>;
}

export function DataTable({series, column}: {series: Series[]; column: string}) {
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

export function SeriesPicker({series, onChange}: {series: HistorySeries; onChange: (series: HistorySeries) => void}) {
  return <label className="citizen-range">Data source
    <select aria-label="Data source" value={series} onChange={event => onChange(event.target.value as HistorySeries)}>
      {Object.entries(seriesLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>;
}
