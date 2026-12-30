import type { City, Snapshot } from "./api";
import { displayedReading, freshnessLabel } from "./citizen-data";
import type { CitizenNavigate } from "./citizen-routing";
import { navigateLink, href } from "./citizen-routing";

export function SavedCities({cities, catalogue, busy, navigate, onRemove}: {
  cities: City[]; catalogue: Snapshot[] | undefined; busy: boolean;
  navigate: CitizenNavigate; onRemove: (city: City) => Promise<void>;
}) {
  return <section className="citizen-panel" aria-label="Saved cities">
    {cities.length === 0 ? <p>No saved cities.{" "}
      <a href="/monitor" onClick={event => navigateLink(event, () => navigate("/monitor"))}>Find a city</a></p>
      : <ul className="citizen-city-list">{cities.map(city => {
        const item = catalogue?.find(snapshot => snapshot.city.id === city.id);
        const reading = item && displayedReading(item);
        return <li key={city.id}>
          <div>
            <a href={href("/monitor", city.id)}
              onClick={event => navigateLink(event, () => navigate("/monitor", city.id))}>{city.name}</a>
            {item && <span style={{marginLeft: 10}}>{reading ? `AQI ${Math.round(reading.aqi)} · ${freshnessLabel(item)}` : freshnessLabel(item)}</span>}
          </div>
          <button type="button" className="secondary" disabled={busy} onClick={() => void onRemove(city)}>
            Remove
          </button>
        </li>;
      })}</ul>}
  </section>;
}
