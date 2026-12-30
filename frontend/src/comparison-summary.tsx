import { timestamp } from "./api";
import type { HistorySeries } from "./analytics/statistics";
import { seriesLabels, formatMetricValue } from "./trend-controls";

export function ComparisonSummary({comparison, source, threshold}: {
  comparison: import("./analytics/statistics").ComparisonResult;
  source: HistorySeries; threshold: number;
}) {
  const cleanest = comparison.ranking.length >= 2
    ? comparison.cities.find(c => c.id === comparison.ranking[0]) : undefined;
  const highest = comparison.ranking.length >= 2
    ? comparison.cities.find(c => c.id === comparison.ranking[comparison.ranking.length - 1]) : undefined;
  return <>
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
  </>;
}
