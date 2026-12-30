import { useEffect, useId, useState } from "react";
import { epoch } from "./api";
import type { City, Region, Snapshot } from "./api";
import { displayedReading } from "./citizen-data";

export function CityPicker({cities, regions, selected, onChoose}: {
  cities: City[]; regions: Region[]; selected?: City; onChoose: (city: number) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const results = cities.filter(city => city.name.toLowerCase().includes(query.trim().toLowerCase()));
  const itemId = (index: number) => id + "-city-" + index;
  function choose(city: City) {
    setQuery("");
    setOpen(false);
    setActive(-1);
    onChoose(city.id);
  }
  function close() {
    setOpen(false);
    setActive(-1);
    setQuery("");
  }
  useEffect(() => {
    setQuery("");
    setOpen(false);
    setActive(-1);
  }, [selected?.id]);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(itemId(active))?.scrollIntoView({block: "nearest"});
  }, [active, id, open]);
  return <div className="city-picker">
    <label htmlFor={id}>Choose a city</label>
    <input id={id} type="search" maxLength={120} role="combobox" autoComplete="off" value={query} placeholder={selected?.name}
      aria-autocomplete="list" aria-expanded={open} aria-controls={open ? id + "-results" : undefined}
      aria-activedescendant={open && results[active] ? itemId(active) : undefined}
      onFocus={() => setOpen(true)}
      onClick={() => setOpen(true)}
      onBlur={close}
      onChange={event => { setQuery(event.target.value); setOpen(true); setActive(-1); }}
      onKeyDown={event => {
        if (event.key === "Escape") { close(); event.preventDefault(); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
          setActive(value => event.key === "ArrowDown" ? Math.min(value + 1, results.length - 1) : value < 0 ? results.length - 1 : Math.max(value - 1, 0));
        }
        const match = results[active] ?? (results.length === 1 ? results[0] : undefined);
        if (event.key === "Enter" && open && match) {
          event.preventDefault();
          choose(match);
        }
      }} />
    {open && <div className="city-picker-results">
      <ul id={id + "-results"} role="listbox" aria-label="Cities">
        {results.map((city, index) => <li key={city.id} role="option" id={itemId(index)} aria-selected={index === active}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(city)}>
          <strong>{city.name}</strong>
          <span>{regions.find(region => region.id === city.region_id)?.name}</span>
        </li>)}
      </ul>
      {results.length === 0 && <p className="citizen-note" role="status">No matching cities.</p>}
    </div>}
  </div>;
}

export function defaultMonitorCity(cities: Snapshot[], favorites: City[] | undefined, lastCity: number | undefined) {
  const remembered = cities.find(item => item.city.id === lastCity);
  if (remembered) return remembered;
  const saved = new Set(favorites?.map(city => city.id));
  const byReading = cities.map(item => ({item, reading: displayedReading(item)})).sort((a, b) =>
    (b.reading ? epoch(b.reading.recorded_at) : 0) - (a.reading ? epoch(a.reading.recorded_at) : 0)
  );
  return byReading.find(({item}) => saved.has(item.city.id))?.item ??
    byReading.find(({item}) => item.freshness === "recent" && item.display_kind === "station")?.item ??
    byReading.find(({reading}) => reading)?.item ?? cities[0];
}
