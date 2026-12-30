import type { Snapshot } from "./api";
import { displayedReading } from "./citizen-data";
import type { MetricKey } from "./analytics/statistics";

export function Pollutants({
  snapshot,
  activeMetric = "aqi",
  onInspectMetric,
}: {
  snapshot: Snapshot;
  activeMetric?: MetricKey;
  onInspectMetric?: (metric: MetricKey) => void;
}) {
  const observation = displayedReading(snapshot);
  if (!observation || snapshot.display_kind === "estimate") return null;
  if (observation.source === "PAQI_HAWANAMA") return <section className="monitor-telemetry">
    <h2>Fine particulate matter</h2>
    {observation.pm25 === null
      ? <p>PM2.5 concentration unavailable.</p>
      : <div className="monitor-telemetry-grid">
          <button
            type="button"
            className="telemetry-card"
            aria-pressed={activeMetric === "pm25"}
            onClick={() => onInspectMetric?.(activeMetric === "pm25" ? "aqi" : "pm25")}
          >
            <span className="telemetry-card-label">PM₂.₅ concentration</span>
            <strong className="telemetry-card-value">{observation.pm25} <span>µg/m³</span></strong>
            <small>{activeMetric === "pm25" ? "Showing PM2.5 trend · click for AQI" : "Inspect PM2.5 trend"}</small>
          </button>
        </div>}
    <p className="citizen-note">Station-based city average from PAQI Hawanama.</p>
  </section>;
  const waqiSpecs: {key: Exclude<MetricKey, "aqi">; label: string; rawKey: string; value: number | null}[] = [
    {key: "pm25", label: "PM₂.₅", rawKey: "pm25", value: observation.pm25},
    {key: "pm10", label: "PM₁₀", rawKey: "pm10", value: observation.pm10},
    {key: "no2", label: "NO₂", rawKey: "no2", value: observation.no2},
    {key: "co", label: "CO", rawKey: "co", value: observation.co},
  ];
  const reported = waqiSpecs.filter((item): item is typeof item & {value: number} => item.value !== null);
  const dominantKey = observation.dominant_pollutant?.toLowerCase().replace(/[^a-z0-9]/g, "");
  return <section className="monitor-telemetry">
    <h2>Pollutants</h2>
    {observation.dominant_pollutant && <p>Dominant pollutant <strong>{observation.dominant_pollutant.toUpperCase()}</strong></p>}
    {observation.source === "WAQI" && reported.length > 0
      ? <><p className="citizen-note">WAQI pollutant AQI sub-indices. Select a card to inspect its trend.</p>
        <div className="monitor-telemetry-grid">
          {reported.map(item => {
            const isActive = activeMetric === item.key;
            const isDominant = dominantKey === item.rawKey;
            return <button
              type="button"
              key={item.key}
              className="telemetry-card"
              aria-pressed={isActive}
              onClick={() => onInspectMetric?.(isActive ? "aqi" : item.key)}
            >
              <span className="telemetry-card-label">
                {item.label}{isDominant ? " · Dominant" : ""}
              </span>
              <strong className="telemetry-card-value">{item.value} <span>sub-index</span></strong>
              <small>{isActive ? "Showing trend · click for AQI" : "Inspect trend"}</small>
            </button>;
          })}
        </div></>
      : <p className="citizen-note">No pollutant sub-indices were reported.</p>}
  </section>;
}
