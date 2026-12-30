import type { City, Region, Snapshot } from "./api";
import { aqiBand, displayedReading, freshnessLabel } from "./citizen-data";
import type { CitizenNavigate } from "./citizen-routing";
import { navigateLink, href } from "./citizen-routing";

export function MonitorCityList({cities, selected, regions, onChoose, navigate}: {
  cities: Snapshot[]; selected: City; regions: Region[]; onChoose: (cityId: number) => void; navigate: CitizenNavigate;
}) {
  const others = cities.filter(item => item.city.id !== selected.id).map(item => ({
    item, reading: displayedReading(item), inRegion: item.city.region_id === selected.region_id,
  })).sort((a, b) =>
    Number(b.inRegion) - Number(a.inRegion) || Number(Boolean(b.reading)) - Number(Boolean(a.reading)) ||
    a.item.city.name.localeCompare(b.item.city.name)
  ).slice(0, 5);
  return <section className="monitor-discovery" aria-labelledby="monitor-discovery-title">
    <div className="citizen-section-heading">
      <h2 id="monitor-discovery-title">Other cities</h2>
      <a href="/catalogue" onClick={event => navigateLink(event, () => navigate("/catalogue"))}>All cities</a>
    </div>
    {others.length === 0 && <p className="citizen-note">No other cities are available.</p>}
    <ul>
      {others.map(({item, reading}) => {
        const {city} = item;
        const band = reading ? aqiBand(reading.aqi) : undefined;
        const region = regions.find(value => value.id === city.region_id);
        return <li key={city.id}>
          <a href={href("/monitor", city.id)} onClick={event => navigateLink(event, () => onChoose(city.id))}>
            <span className="monitor-other-city">
              <strong>{city.name}</strong>
              {region && <small>{region.name}</small>}
            </span>
            <span className="monitor-other-reading">
              {reading && <strong style={{color: band?.color}}>{reading.aqi} <span>US AQI</span></strong>}
              <small>{freshnessLabel(item)}</small>
            </span>
          </a>
        </li>;
      })}
    </ul>
  </section>;
}
