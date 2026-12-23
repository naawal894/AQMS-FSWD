import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { ApiError, request, timestamp } from "./api";
import type { City, Profile, Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands, freshnessLabel, useResource } from "./citizen-data";
import "./citizen.css";

const CityHistory = lazy(() => import("./citizen-trends").then(module => ({default: module.CityHistory})));
const CityForecast = lazy(() => import("./citizen-trends").then(module => ({default: module.CityForecast})));
const CityComparison = lazy(() => import("./citizen-trends").then(module => ({default: module.CityComparison})));
const CitizenMap = lazy(() => import("./citizen-map"));

const pages = {
  "/monitor": "Air quality", "/map": "Map", "/compare": "Compare", "/favorites": "Favorites",
  "/alerts": "Alerts", "/reports": "My reports", "/feedback": "Feedback", "/profile": "Profile",
};
export type CitizenPath = keyof typeof pages;
export type WorkflowPage = "alerts" | "reports" | "feedback" | "profile";
export type CitizenNavigate = (path: CitizenPath, city?: number) => void;

function validPath(path: string): path is CitizenPath {
  return Object.hasOwn(pages, path);
}

function readLocation() {
  const {pathname, search} = window.location;
  const normalized = pathname === "/" ? "/monitor" : pathname;
  const city = Number(new URLSearchParams(search).get("city"));
  const allowed = validPath(normalized);
  return {
    path: (allowed ? normalized : "/monitor") as CitizenPath,
    rawPathname: normalized,
    allowed,
    city: Number.isSafeInteger(city) && city > 0 ? city : undefined,
  };
}

function href(path: CitizenPath, city?: number) {
  return city === undefined ? path : `${path}?city=${city}`;
}

function navigateLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  navigate();
}

function CityPicker({cities, regions, selected, onChoose}: {
  cities: City[]; regions: Region[]; selected?: City; onChoose: (city: number) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState(selected?.name ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const results = cities.filter(city => city.name.toLowerCase().includes(query.trim().toLowerCase()));
  const itemId = (index: number) => id + "-city-" + index;
  function choose(city: City) {
    setQuery(city.name);
    setOpen(false);
    setActive(-1);
    onChoose(city.id);
  }
  function close() {
    setOpen(false);
    setActive(-1);
    setQuery(selected?.name ?? "");
  }
  useEffect(() => { setQuery(selected?.name ?? ""); }, [selected?.id, selected?.name]);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(itemId(active))?.scrollIntoView({block: "nearest"});
  }, [active, id, open]);
  return <div className="city-picker">
    <label htmlFor={id}>Choose a city</label>
    <input id={id} type="search" role="combobox" autoComplete="off" value={query}
      aria-autocomplete="list" aria-expanded={open} aria-controls={open ? id + "-results" : undefined}
      aria-activedescendant={open && results[active] ? itemId(active) : undefined}
      onFocus={event => { event.currentTarget.select(); setOpen(true); }}
      onBlur={close}
      onChange={event => { setQuery(event.target.value); setOpen(true); setActive(-1); }}
      onKeyDown={event => {
        if (event.key === "Escape") { close(); event.preventDefault(); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
          setActive(value => event.key === "ArrowDown" ? Math.min(value + 1, results.length - 1) : Math.max(value - 1, 0));
        }
        if (event.key === "Enter" && open && results[active]) {
          event.preventDefault();
          choose(results[active]);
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

function CityLinks({cities, selected, navigate, path}: {
  cities: Snapshot[]; selected?: number; navigate: CitizenNavigate; path: "/monitor" | "/map";
}) {
  return <ul className="citizen-city-list">
    {cities.map(item => <li key={item.city.id} className={item.city.id === selected ? "citizen-city-selected" : undefined}>
      <a href={href(path, item.city.id)} aria-current={item.city.id === selected ? "location" : undefined}
        onClick={event => navigateLink(event, () => navigate(path, item.city.id))}>{item.city.name}</a>
      <span>{item.observation ? `AQI ${item.observation.aqi} · ${freshnessLabel(item)}` : freshnessLabel(item)}</span>
    </li>)}
  </ul>;
}

function MonitoringMap({cities, selected, navigate, full = false}: {
  cities: Snapshot[]; selected?: number; navigate: CitizenNavigate; full?: boolean;
}) {
  const mapCities = useMemo(() => full || selected === undefined ? cities
    : cities.filter(item => item.city.id === selected), [cities, full, selected]);
  return <section className="citizen-panel citizen-map-panel">
    <div className="citizen-section-heading"><h2>Monitored cities</h2>
      {!full && <a href={href("/map", selected)} onClick={event => navigateLink(event, () => navigate("/map", selected))}>Open map</a>}
    </div>
    <Suspense fallback={<p role="status">Loading city map…</p>}>
      <CitizenMap cities={mapCities} selected={selected} onSelect={id => navigate(full ? "/map" : "/monitor", id)} />
    </Suspense>
    {full && <details><summary>AQI map legend</summary><ul className="citizen-series-key">
      {aqiBands.map(band => <li key={band.label}><span style={{backgroundColor: band.color}} />{band.label}</li>)}
      <li>Dashed outline · Last reported</li><li>Hollow marker · No reading</li>
    </ul></details>}
    {full && selected && <p><a href={href("/monitor", selected)}
      onClick={event => navigateLink(event, () => navigate("/monitor", selected))}>View selected city’s air quality</a></p>}
    <div className={full ? undefined : "citizen-map-list-preview"}>
      <CityLinks cities={mapCities} selected={selected} navigate={navigate} path={full ? "/map" : "/monitor"} />
    </div>
  </section>;
}

function ObservationPanel({snapshot, region, saved, busy, onSave, navigate}: {
  snapshot: Snapshot; region?: string; saved?: boolean; busy: boolean;
  onSave: () => void; navigate: CitizenNavigate;
}) {
  const {city, observation, provider_status} = snapshot;
  const severity = observation?.source === "WAQI" ? aqiBand(observation.aqi) : undefined;
  return <section className="citizen-panel citizen-observation" aria-labelledby="city-observation-title">
    <div className="citizen-observation-body">
      <div>
        {region && region !== city.name && <p className="citizen-note">{region}</p>}
        <h2 id="city-observation-title">{city.name}</h2>
        {observation && <><p className="citizen-aqi">{observation.aqi} <small>AQI</small></p>
          {severity && <p className="citizen-severity" style={{color: severity.color}}>{severity.label}</p>}</>}
        {!observation && <p className="citizen-observation-empty">{freshnessLabel(snapshot)}</p>}
      </div>
      <div className="citizen-observation-meta">
        {observation && <>
          <p className="citizen-freshness">{freshnessLabel(snapshot)}</p>
          <dl>
            <div><dt>Observed</dt><dd>{timestamp(observation.recorded_at)}</dd></div>
            <div><dt>Source</dt><dd>{observation.source === "WAQI"
              ? <a href="https://aqicn.org/api/">World Air Quality Index</a> : observation.source}</dd></div>
            {observation.fetched_at && <div><dt>Fetched by AQMS</dt><dd>{timestamp(observation.fetched_at)}</dd></div>}
          </dl>
        </>}
        {provider_status === "unavailable" && <p className="citizen-note">The data provider couldn’t be reached on the latest check.</p>}
      </div>
    </div>
    <div className="citizen-actions">
      <a className="citizen-button" href={href("/alerts", city.id)}
        onClick={event => navigateLink(event, () => navigate("/alerts", city.id))}>Set an alert</a>
      {saved !== undefined && <button className="secondary" disabled={busy} onClick={onSave}>
        {busy ? "Saving…" : saved ? "Remove saved city" : "Save city"}
      </button>}
      <a className="citizen-button citizen-secondary" href={href("/reports", city.id)}
        onClick={event => navigateLink(event, () => navigate("/reports", city.id))}>Report an incident</a>
    </div>
  </section>;
}

function Pollutants({snapshot}: {snapshot: Snapshot}) {
  const observation = snapshot.observation;
  if (!observation) return null;
  const values = [["PM₂.₅", observation.pm25], ["PM₁₀", observation.pm10],
    ["NO₂", observation.no2], ["CO", observation.co]] as const;
  return <section className="citizen-panel">
    <h2>Pollutants</h2>
    {observation.dominant_pollutant && <p>Dominant pollutant <strong>{observation.dominant_pollutant.toUpperCase()}</strong></p>}
    {observation.source === "WAQI" && values.some(([, value]) => value !== null)
      ? <><p className="citizen-note">Pollutant AQI sub-indices</p><dl className="citizen-pollutants">
        {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "Not reported"}</dd></div>)}
      </dl></>
      : <p className="citizen-note">No pollutant sub-indices were reported.</p>}
  </section>;
}

export function CitizenDashboard({token, profile, onSignOut, renderPage}: {
  token: string; profile: Profile; onSignOut: () => void;
  renderPage: (
    page: WorkflowPage,
    cities: Snapshot[],
    regions: Region[],
    provinces: Province[],
    navigate: CitizenNavigate,
    selected?: number,
  ) => ReactNode;
}) {
  const [location, setLocation] = useState(readLocation);
  const [revision, setRevision] = useState(0);
  const [savedRevision, setSavedRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const api: RequestApi = useCallback(async <T,>(path: string, init?: RequestInit) => {
    try { return await request<T>(path, token, init); }
    catch (error) {
      if (error instanceof ApiError && error.status === 401 && !init?.signal?.aborted) onSignOut();
      throw error;
    }
  }, [token, onSignOut]);
  const catalogue = useResource<Snapshot[]>(api, "/cities", revision);
  const regions = useResource<Region[]>(api, "/regions", revision);
  const provinces = useResource<Province[]>(api, "/provinces", revision);
  const favorites = useResource<City[]>(api, "/favorites", savedRevision);
  const selected = catalogue.data?.find(item => item.city.id === location.city);
  const recentCount = catalogue.data?.filter(item => item.freshness === "recent").length;
  const cachedCount = catalogue.data?.filter(item => item.freshness === "cached").length;
  const cityOptions = useMemo(() => catalogue.data?.map(item => item.city) ?? [], [catalogue.data]);
  const saved = selected && favorites.data ? favorites.data.some(city => city.id === selected.city.id) : undefined;

  useEffect(() => {
    if (window.location.pathname === "/") {
      window.history.replaceState(null, "", "/monitor" + window.location.search);
    }
    const changed = () => { setLocation(readLocation()); setMenuOpen(false); setNotice(""); setSaveError(""); };
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);

  const pageTitle = location.allowed ? pages[location.path] : "Access denied";
  useEffect(() => { document.title = `${pageTitle} · AQMS`; }, [pageTitle]);

  const navigate: CitizenNavigate = useCallback((path, city) => {
    const target = href(path, city);
    if (target === window.location.pathname + window.location.search) return;
    window.history.pushState(null, "", target);
    setLocation({path, rawPathname: path, allowed: true, city});
    setMenuOpen(false);
    setNotice("");
    setSaveError("");
    window.scrollTo(0, 0);
    heading.current?.focus({preventScroll: true});
  }, []);

  async function toggleFavorite() {
    if (!selected || saved === undefined || busy) return;
    const {city} = selected;
    setBusy(true); setSaveError(""); setNotice("");
    try {
      await api(`/favorites/${city.id}`, {method: saved ? "DELETE" : "POST"});
      setSavedRevision(value => value + 1);
      setNotice(saved ? `${city.name} removed from favorites.` : `${city.name} saved to favorites.`);
    } catch {
      setSaveError("Couldn’t confirm the change. Check Favorites before trying again.");
      setSavedRevision(value => value + 1);
    } finally { setBusy(false); }
  }

  async function removeFavoriteCity(city: City) {
    if (busy) return;
    setBusy(true); setSaveError(""); setNotice("");
    try {
      await api(`/favorites/${city.id}`, {method: "DELETE"});
      setSavedRevision(value => value + 1);
      setNotice(`${city.name} removed from favorites.`);
    } catch {
      setSaveError("Couldn’t confirm removal. Reloading saved cities.");
      setSavedRevision(value => value + 1);
    } finally { setBusy(false); }
  }

  const monitoring = location.allowed && (location.path === "/monitor" || location.path === "/map" || location.path === "/compare");
  const workflow = location.allowed && (location.path === "/alerts" || location.path === "/reports" || location.path === "/feedback" || location.path === "/profile");
  const workflowNeedsCities = location.path === "/reports" || location.path === "/alerts";
  const navigation = <ul>{(Object.entries(pages) as [CitizenPath, string][]).map(([path, label]) =>
    <li key={path}><a href={path} aria-current={location.allowed && location.path === path ? "page" : undefined}
      onClick={event => navigateLink(event, () => navigate(path))}>{label}</a></li>)}</ul>;
  return <div className="citizen-shell">
    <a className="citizen-skip" href="#citizen-main">Skip to content</a>
    <header className="citizen-topbar">
      <a href="/monitor" className="citizen-brand" onClick={event => navigateLink(event, () => navigate("/monitor"))}>AQMS</a>
      <div className="citizen-session"><span>{profile.name}</span>
        <button className="secondary" onClick={onSignOut}>Sign out</button>
        <button className="secondary citizen-menu-button" id="citizen-menu-button" aria-expanded={menuOpen}
          aria-controls="citizen-mobile-nav" onClick={() => setMenuOpen(value => !value)}>Menu</button>
      </div>
    </header>
    <nav id="citizen-mobile-nav" className="citizen-mobile-nav" aria-label="Citizen navigation" hidden={!menuOpen}
      onKeyDown={event => { if (event.key === "Escape") { setMenuOpen(false); document.getElementById("citizen-menu-button")?.focus(); } }}>
      {navigation}
    </nav>
    <div className="citizen-layout">
      <nav className="citizen-sidebar" aria-label="Citizen navigation">{navigation}</nav>
      <main className="citizen-main" id="citizen-main">
        <div className="citizen-page-heading"><h1 ref={heading} tabIndex={-1}>{pageTitle}</h1>
          {location.allowed && location.path === "/monitor" && catalogue.data && cityOptions.length > 0 &&
            <CityPicker cities={cityOptions} regions={regions.data ?? []}
              selected={selected?.city} onChoose={id => navigate("/monitor", id)} />}
        </div>
        {!location.allowed && (
          <section className="citizen-panel" role="alert">
            <h2>403 — Citizen accounts cannot access {location.rawPathname}</h2>
            <p className="citizen-note" style={{marginTop: 8}}>
              That page is unavailable or restricted to administrative staff roles.
            </p>
            <div style={{marginTop: 14}}>
              <button onClick={() => navigate("/monitor")}>Go to Air quality</button>
            </div>
          </section>
        )}
        {(monitoring || (location.allowed && workflowNeedsCities)) && catalogue.error && <p className="citizen-panel" role="alert">
          Couldn’t load the city catalogue.{" "}
          <button className="secondary" onClick={() => setRevision(value => value + 1)}>Try again</button>
        </p>}
        {(monitoring || (location.allowed && workflowNeedsCities)) && catalogue.loading && <p role="status">Loading cities…</p>}
        {monitoring && catalogue.data?.length === 0 && <p className="citizen-panel">No cities are available.</p>}
        {notice && <p className="citizen-notice" role="status">{notice}</p>}
        {saveError && <p className="citizen-notice" role="alert">{saveError}</p>}
        {location.allowed && (location.path === "/monitor" || location.path === "/favorites") && favorites.error &&
          <p className="citizen-notice" role="alert">Couldn’t load saved cities.{" "}
            <button className="secondary" onClick={() => setSavedRevision(value => value + 1)}>Try again</button></p>}
        {location.allowed && location.path === "/monitor" && catalogue.data && catalogue.data.length > 0 && <>
          <p className="citizen-note">
            {catalogue.data.length} cities · {recentCount} with recent readings · {cachedCount} with last reported readings
            {" · "}{catalogue.data.length - (recentCount ?? 0) - (cachedCount ?? 0)} with no reading
          </p>
          {selected ? <>
            <ObservationPanel snapshot={selected} region={regions.data?.find(region => region.id === selected.city.region_id)?.name}
              saved={saved} busy={busy} navigate={navigate} onSave={() => void toggleFavorite()} />
            <div className="citizen-primary-grid">
              <Suspense fallback={<p role="status">Loading history…</p>}><CityHistory city={selected.city} api={api} revision={revision} /></Suspense>
              <MonitoringMap cities={catalogue.data} selected={selected.city.id} navigate={navigate} />
            </div>
            <div className="citizen-primary-grid">
              <Suspense fallback={<p role="status">Loading forecast…</p>}><CityForecast city={selected.city} api={api} revision={revision} /></Suspense>
              <Pollutants snapshot={selected} />
            </div>
          </> : <>
            <p className="citizen-notice">{location.city ? "That city isn’t available. Choose another city." : "Choose a city to see its latest observation and trends."}</p>
            <MonitoringMap cities={catalogue.data} navigate={navigate} />
          </>}
        </>}
        {location.allowed && location.path === "/map" && Boolean(catalogue.data?.length) && <MonitoringMap
          cities={catalogue.data!} selected={selected?.city.id} full navigate={navigate} />}
        {location.allowed && location.path === "/compare" && Boolean(cityOptions.length) && <Suspense fallback={<p role="status">Loading comparison…</p>}>
          <CityComparison api={api} cityOptions={cityOptions} regions={regions.data} />
        </Suspense>}
        {location.allowed && location.path === "/favorites" && favorites.loading && <p role="status">Loading favorites…</p>}
        {location.allowed && location.path === "/favorites" && favorites.data && <section className="citizen-panel" aria-label="Saved cities">
          {favorites.data.length === 0 ? <p>No saved cities.{" "}
            <a href="/monitor" onClick={event => navigateLink(event, () => navigate("/monitor"))}>Find a city</a></p>
            : <ul className="citizen-city-list">{favorites.data.map(city => {
              const item = catalogue.data?.find(snapshot => snapshot.city.id === city.id);
              return <li key={city.id}>
                <div>
                  <a href={href("/monitor", city.id)}
                    onClick={event => navigateLink(event, () => navigate("/monitor", city.id))}>{city.name}</a>
                  {item && <span style={{marginLeft: 10}}>{item.observation ? `AQI ${item.observation.aqi} · ${freshnessLabel(item)}` : freshnessLabel(item)}</span>}
                </div>
                <button type="button" className="secondary" disabled={busy} onClick={() => void removeFavoriteCity(city)}>
                  Remove
                </button>
              </li>;
            })}</ul>}
        </section>}
        {workflow && (!workflowNeedsCities || catalogue.data) &&
          renderPage(
            location.path.slice(1) as WorkflowPage,
            catalogue.data ?? [],
            regions.data ?? [],
            provinces.data ?? [],
            navigate,
            selected?.city.id,
          )}
      </main>
    </div>
  </div>;
}
