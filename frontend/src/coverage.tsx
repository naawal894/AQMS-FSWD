import type { CSSProperties } from "react";
import { timestamp } from "./api";
import type { Snapshot } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";

type CoverageProps = {
  cities: Snapshot[];
  selected?: number;
  onSelect: (id: number) => void;
};

export function CityCards({cities, selected, onSelect}: CoverageProps) {
  return <><ul className="coverage-cards" aria-label="City air quality cards">
    {cities.map(item => {
      const reading = displayedReading(item);
      const band = reading ? aqiBand(reading.aqi) : undefined;
      return <li key={item.city.id}>
        <button type="button" className="coverage-city" aria-pressed={selected === item.city.id}
          style={{"--aqi-accent": band?.color ?? "#53677a"} as CSSProperties}
          onClick={() => onSelect(item.city.id)}>
          <span className="coverage-city-top">
            <strong>{item.city.name}</strong>
            <span className="coverage-city-state" data-state={item.display_kind === "estimate" ? "estimate" : item.freshness}>
              {freshnessLabel(item)}
            </span>
          </span>
          <span className="coverage-city-reading">
            <strong>{reading ? Math.round(reading.aqi) : "—"}</strong>
            <span>{reading ? "US AQI" : "AQI"}</span>
          </span>
          <span className="coverage-city-band">{band?.label ?? "Awaiting a reading"}</span>
          {reading && <span className="coverage-city-meta">
            <span>{sourceLabel(reading.source)}</span>
            <time dateTime={reading.recorded_at}>{timestamp(reading.recorded_at)}</time>
          </span>}
        </button>
      </li>;
    })}
  </ul>
    <p className="coverage-attribution">
      Sources · <a href="https://hawanama-dashboard.web.app/about/">PAQI Hawanama</a>
      {" · "}<a href="https://aqicn.org/api/">WAQI</a>{" · "}
      <a href="https://open-meteo.com/en/docs/air-quality-api">Open-Meteo / Copernicus CAMS</a>
    </p>
  </>;
}
