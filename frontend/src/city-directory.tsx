import { useMemo, useState } from "react";
import { timestamp } from "./api";
import type { City, Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands, displayedReading, freshnessLabel, sourceLabel, useResource } from "./citizen-data";
import "./city-directory.css";

type CatalogueMetadata = {
  aliases: Record<number, string[]>;
  pending: {provider_id: number; name: string; province: string; reason: string}[];
};

type DirectoryProps = {
  api: RequestApi;
  cities: Snapshot[];
  regions: Region[];
  provinces: Province[];
  detailPath: string;
  revision: number;
  favorites?: {cities: City[] | undefined; busy: boolean; toggle: (city: City) => void};
};

const availabilityOptions = ["Measured", "Last measured", "Model estimate", "No reading available", "Needs verification"];
const sources = ["WAQI", "PAQI_HAWANAMA", "OPEN_METEO_CAMS"];

export function CityDirectory({api, cities, regions, provinces, detailPath, revision, favorites}: DirectoryProps) {
  const [query, setQuery] = useState("");
  const [province, setProvince] = useState("");
  const [region, setRegion] = useState("");
  const [availability, setAvailability] = useState("");
  const [source, setSource] = useState("");
  const [severity, setSeverity] = useState("");
  const [sort, setSort] = useState("name");
  const [attempt, setAttempt] = useState(0);
  const metadata = useResource<CatalogueMetadata>(api, "/catalogue", revision + attempt);
  const regionById = useMemo(() => new Map(regions.map(item => [item.id, item])), [regions]);
  const provinceById = useMemo(() => new Map(provinces.map(item => [item.id, item])), [provinces]);
  const saved = new Set(favorites?.cities?.map(city => city.id));
  const search = query.trim().toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(search);
  const pending = metadata.data?.pending ?? [];

  const visible = cities.map(snapshot => {
    const division = regionById.get(snapshot.city.region_id);
    const territory = division && provinceById.get(division.province_id);
    const reading = displayedReading(snapshot);
    const aliases = metadata.data?.aliases[snapshot.city.id] ?? [];
    return {
      snapshot, division, territory, reading, aliases,
      state: freshnessLabel(snapshot),
      band: reading ? aqiBand(reading.aqi) : undefined,
    };
  }).filter(item =>
    (!province || item.territory?.name === province) &&
    (!region || item.division?.id === Number(region)) &&
    (!availability || item.state === availability) &&
    (!source || item.reading?.source === source) &&
    (!severity || item.band?.label === severity) &&
    [item.snapshot.city.name, ...item.aliases].some(matches)
  ).sort((a, b) =>
    (sort === "aqi" ? (b.reading?.aqi ?? -1) - (a.reading?.aqi ?? -1) : 0) ||
    a.snapshot.city.name.localeCompare(b.snapshot.city.name) || a.snapshot.city.id - b.snapshot.city.id
  );

  const pendingVisible = pending.filter(item =>
    (!availability || availability === "Needs verification") &&
    (!province || item.province === province) && !region && !source && !severity && matches(item.name)
  );

  return <section className="city-directory" aria-label="City directory">
    <div className="directory-filters">
      <label className="directory-search">Search cities or aliases
        <input type="search" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label>Province or territory
        <select value={province} onChange={event => {setProvince(event.target.value); setRegion("");}}>
          <option value="">All areas</option>
          {provinces.map(item => <option key={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>Region
        <select value={region} onChange={event => setRegion(event.target.value)}>
          <option value="">All regions</option>
          {regions.filter(item => !province || provinceById.get(item.province_id)?.name === province)
            .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>Availability
        <select value={availability} onChange={event => setAvailability(event.target.value)}>
          <option value="">Any availability</option>
          {availabilityOptions.filter(option => option !== "Needs verification" || pending.length > 0)
            .map(option => <option key={option}>{option}</option>)}
        </select>
      </label>
      <label>Source
        <select value={source} onChange={event => setSource(event.target.value)}>
          <option value="">Any source</option>
          {sources.map(item => <option key={item} value={item}>{sourceLabel(item)}</option>)}
        </select>
      </label>
      <label>AQI category
        <select value={severity} onChange={event => setSeverity(event.target.value)}>
          <option value="">Any category</option>
          {aqiBands.map(band => <option key={band.label}>{band.label}</option>)}
        </select>
      </label>
      <label>Sort by
        <select value={sort} onChange={event => setSort(event.target.value)}>
          <option value="name">Name (A–Z)</option>
          <option value="aqi">AQI (highest first)</option>
        </select>
      </label>
    </div>

    {metadata.loading && <p role="status">Loading catalogue aliases and review entries…</p>}
    {metadata.error && <p role="alert">Couldn’t load catalogue aliases and review entries.{" "}
      <button type="button" className="secondary" onClick={() => setAttempt(value => value + 1)}>Try again</button>
    </p>}
    <p className="directory-count" role="status">
      Showing {visible.length} of {cities.length} mapped locations{pending.length > 0 &&
        ` and ${pendingVisible.length} of ${pending.length} entries awaiting verification`}.
    </p>
    {!visible.length && !pendingVisible.length && !metadata.loading && <p>No locations match these filters.</p>}

    <ul className="directory-list" aria-label="Mapped locations">
      {visible.map(({snapshot: {city}, division, territory, aliases, reading, state, band}) => <li key={city.id}>
        <div className="directory-place">
          <a href={`${detailPath}?city=${city.id}`}>{city.name}</a>
          {aliases.length > 0 && <span className="citizen-note">Also listed as {aliases.join(", ")}</span>}
          <span className="citizen-note">{[division?.name, territory?.name].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="directory-reading">
          {reading && <strong style={{color: band?.color}}>{Math.round(reading.aqi)} <span>US AQI</span></strong>}
          {band && <span>{band.label}</span>}
          <span>{state}</span>
          {reading && <small>{sourceLabel(reading.source)} · <time dateTime={reading.recorded_at}>
            {timestamp(reading.recorded_at)}
          </time></small>}
        </div>
        <div className="directory-actions">
          {city.latitude !== null && city.longitude !== null && <a href={`/map?city=${city.id}`}
            aria-label={`View ${city.name} on map`}>Map</a>}
          <a href={`/compare?city=${city.id}`} aria-label={`Compare ${city.name}`}>Compare</a>
          {favorites && <button type="button" className="secondary" disabled={favorites.busy || !favorites.cities}
            aria-pressed={saved.has(city.id)} aria-label={`${saved.has(city.id) ? "Saved" : "Save"} ${city.name}`} onClick={() => favorites.toggle(city)}>
            {saved.has(city.id) ? "Saved" : "Save"}
          </button>}
        </div>
      </li>)}
    </ul>

    {pendingVisible.length > 0 && <section className="directory-review" aria-labelledby="directory-review-title">
      <h2 id="directory-review-title">Awaiting verification</h2>
      <ul className="directory-list">
        {pendingVisible.map(item => <li key={item.provider_id}>
          <div className="directory-place"><strong>{item.name}</strong><span className="citizen-note">{item.province}</span></div>
          <p className="citizen-note">{item.reason}</p>
        </li>)}
      </ul>
    </section>}
  </section>;
}
