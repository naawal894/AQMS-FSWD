import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { ApiError, epoch, request, timestamp } from "./api";
import type { City, Profile, Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands, displayedReading, freshnessLabel, sourceLabel, useMonitoringRefresh, useResource } from "./citizen-data";
import type { ComparableChange, HistorySeries, MetricKey } from "./analytics/statistics";
import { CityArtwork } from "./city-artwork";
import { CityDetailDrawer } from "./city-detail-drawer";
import { CityDirectory } from "./city-directory";
import { PortalHeader } from "./portal-header";
import { CityCards } from "./coverage";
import "./citizen.css";
import "./monitor.css";

const CityHistory = lazy(() => import("./citizen-trends").then(module => ({default: module.CityHistory})));
const CityForecast = lazy(() => import("./citizen-trends").then(module => ({default: module.CityForecast})));
const CityComparison = lazy(() => import("./citizen-trends").then(module => ({default: module.CityComparison})));
const CitizenMap = lazy(() => import("./citizen-map"));

const pages = {
  "/monitor": "Air quality", "/catalogue": "All cities", "/map": "Map", "/compare": "Compare", "/favorites": "Favorites",
  "/alerts": "Alerts", "/reports": "Report incident", "/reports/status": "Report status", "/feedback": "Feedback", "/profile": "Profile",
};
export type CitizenPath = keyof typeof pages;
export type WorkflowPage = "alerts" | "reports" | "reports/status" | "feedback" | "profile";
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

function defaultMonitorCity(cities: Snapshot[], favorites: City[] | undefined, lastCity: number | undefined) {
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

function MonitoringMap({
  cities,
  selected,
  regions,
  provinces,
  api,
  revision,
  favorites,
  busy,
  onToggleFavorite,
  navigate,
}: {
  cities: Snapshot[];
  selected?: number;
  regions: Region[];
  provinces: Province[];
  api: RequestApi;
  revision: number;
  favorites?: City[];
  busy: boolean;
  onToggleFavorite: (city: City) => void;
  navigate: CitizenNavigate;
}) {
  const [provinceFilter, setProvinceFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "measured" | "estimate">("all");
  const [resetSignal, setResetSignal] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const sortedProvinces = useMemo(
    () => provinces.slice().sort((a, b) => a.name.localeCompare(b.name)),
    [provinces]
  );
  const regionProvince = useMemo(
    () => new Map(regions.map(region => [region.id, region.province_id])),
    [regions]
  );
  const visibleCities = useMemo(() => cities.filter(item => {
    if (provinceFilter && String(regionProvince.get(item.city.region_id) ?? "") !== provinceFilter) return false;
    if (sourceFilter === "measured") return item.display_kind !== "estimate" && Boolean(item.observation);
    if (sourceFilter === "estimate") return item.display_kind === "estimate";
    return true;
  }), [cities, provinceFilter, sourceFilter, regionProvince]);

  const selectedSnapshot = visibleCities.find(item => item.city.id === selected);
  const selectedRegion = regions.find(region => region.id === selectedSnapshot?.city.region_id);
  const selectedProvinceName = provinces.find(province => province.id === selectedRegion?.province_id)?.name;
  const isSaved = selectedSnapshot && favorites ? favorites.some(city => city.id === selectedSnapshot.city.id) : undefined;

  useEffect(() => {
    if (!expanded || selectedSnapshot) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, selectedSnapshot]);

  const measuredCount = visibleCities.filter(item => item.display_kind !== "estimate" && Boolean(item.observation)).length;
  const estimateCount = visibleCities.filter(item => item.display_kind === "estimate").length;
  const selectedProvince = sortedProvinces.find(item => String(item.id) === provinceFilter);
  const selectedCity = selectedSnapshot?.city;
  const allCities = useMemo(() => cities.map(item => item.city), [cities]);

  function handleSearchChoose(id: number) {
    if (!visibleCities.some(item => item.city.id === id)) {
      setProvinceFilter("");
      setSourceFilter("all");
    }
    navigate("/map", id);
  }

  function handleProvinceChange(nextValue: string) {
    setProvinceFilter(nextValue);
    if (!nextValue) setResetSignal(value => value + 1);
  }

  function handleReset() {
    if (selected) navigate("/map");
    setProvinceFilter("");
    setSourceFilter("all");
    setResetSignal(value => value + 1);
  }

  return <section className="citizen-panel citizen-map-panel">
    <div className="citizen-section-heading">
      <h2>Pakistan monitoring map</h2>
      <p className="map-summary" role="status">
        Showing {visibleCities.length} {visibleCities.length === 1 ? "city" : "cities"} · {measuredCount} measured · {estimateCount} {estimateCount === 1 ? "estimate" : "estimates"}
      </p>
    </div>
    <div className="map-toolbar" role="search" aria-label="Map filters">
      <CityPicker cities={allCities} regions={regions} selected={selectedCity} onChoose={handleSearchChoose} />
      <button type="button" className="map-filter-toggle secondary" aria-expanded={filtersOpen}
        aria-controls="map-options" onClick={() => setFiltersOpen(open => !open)}>
        Filters{provinceFilter || sourceFilter !== "all" ? " · active" : ""}
      </button>
      <div id="map-options" data-open={filtersOpen}>
      <div className="map-filter-field">
        <label htmlFor="map-province-filter">Province or territory</label>
        <select id="map-province-filter" value={provinceFilter} onChange={event => handleProvinceChange(event.target.value)}>
          <option value="">All Pakistan</option>
          {sortedProvinces.map(province => <option key={province.id} value={String(province.id)}>{province.name}</option>)}
        </select>
      </div>
      <div className="map-filter-field">
        <label htmlFor="map-source-filter">Data source</label>
        <select id="map-source-filter" value={sourceFilter} onChange={event => setSourceFilter(event.target.value as "all" | "measured" | "estimate")}>
          <option value="all">All sources</option>
          <option value="measured">Measured stations</option>
          <option value="estimate">Model estimates</option>
        </select>
      </div>
      </div>
      <div className="map-toolbar-actions">
        <button type="button" className="secondary" onClick={handleReset}>Reset view</button>
        <button type="button" className="secondary" aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? "Collapse map" : "Expand map"}
        </button>
      </div>
    </div>
    <div className={selectedSnapshot ? "map-workspace has-drawer" : "map-workspace"}>
      <div className="map-canvas-wrap">
        <Suspense fallback={<p role="status">Loading city map.</p>}>
          <CitizenMap
            cities={visibleCities}
            selected={selected}
            onSelect={id => navigate("/map", id)}
            focusProvince={selectedProvince?.name ?? null}
            resetSignal={resetSignal}
            expanded={expanded}
            suppressPopup
          />
        </Suspense>
      </div>
      {selectedSnapshot && <CityDetailDrawer
        snapshot={selectedSnapshot}
        region={selectedRegion?.name}
        province={selectedProvinceName}
        api={api}
        revision={revision}
        saved={isSaved}
        busy={busy}
        onToggleFavorite={() => onToggleFavorite(selectedSnapshot.city)}
        onClose={() => navigate("/map")}
        onNavigate={(path, cityId) => navigate(path, cityId)}
      />}
    </div>
    <details><summary>AQI map legend</summary><ul className="citizen-series-key">
      {aqiBands.map(band => <li key={band.label}><span style={{backgroundColor: band.color}} />{band.label}</li>)}
      <li>Dashed outline · Estimate or last measurement</li><li>Hollow marker · No reading</li>
      <li><span style={{backgroundColor: "transparent", borderBottom: "2px dashed #0f4c3f", borderRadius: 0}} />Administered territory boundary (AJK &amp; Gilgit-Baltistan)</li>
      <li><span style={{backgroundColor: "transparent", borderBottom: "2px dashed #8c4a27", borderRadius: 0}} />Disputed boundary / Line of Control</li>
    </ul></details>
    <CityCards cities={visibleCities} selected={selected} onSelect={id => navigate("/map", id)} />
  </section>;
}

const scaleMax = 500;
const scaleTicks = [0, ...aqiBands.map(band => Math.min(band.max, scaleMax))];

function MonitorAqiScale({aqi}: {aqi: number}) {
  const marker = Math.min(scaleMax, Math.max(0, aqi));
  return <div className="monitor-scale" aria-hidden="true">
    <div className="monitor-scale-bar">
      {aqiBands.map((band, index) => <span key={band.label}
        style={{backgroundColor: band.color, flexBasis: `${(scaleTicks[index + 1] - scaleTicks[index]) / scaleMax * 100}%`}} />)}
      <i className="monitor-scale-marker" style={{left: `${marker / scaleMax * 100}%`}} />
    </div>
    <div className="monitor-scale-ticks">
      {scaleTicks.map(value => <span key={value} style={{left: `${value / scaleMax * 100}%`}}>
        {value}{value === scaleMax ? "+" : ""}
      </span>)}
    </div>
  </div>;
}

const GAUGE_ARC_LENGTH = Math.PI * 48;

function MonitorAqiGauge({aqi, color}: {aqi: number; color: string}) {
  const fraction = Math.min(scaleMax, Math.max(0, aqi)) / scaleMax;
  const dashOffset = GAUGE_ARC_LENGTH * (1 - fraction);
  const angle = Math.PI * (1 - fraction);
  const dotX = 60 + 48 * Math.cos(angle);
  const dotY = 60 - 48 * Math.sin(angle);
  return <div className="monitor-gauge" aria-hidden="true">
    <svg viewBox="0 0 120 68">
      <path d="M 12 60 A 48 48 0 0 1 108 60" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="10" strokeLinecap="round" />
      <path
        className="monitor-gauge-arc"
        d="M 12 60 A 48 48 0 0 1 108 60"
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={GAUGE_ARC_LENGTH}
        strokeDashoffset={dashOffset}
      />
      <circle cx={dotX} cy={dotY} r="4.5" fill="#fff" stroke="#083e32" strokeWidth="2" />
    </svg>
    {aqi > scaleMax && <span>500+ scale</span>}
  </div>;
}

function formatDelta(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function ObservationPanel({snapshot, region, province, saved, busy, comparableChange, onSave, navigate}: {
  snapshot: Snapshot; region?: string; province?: string; saved?: boolean; busy: boolean;
  comparableChange?: ComparableChange | null; onSave: () => void; navigate: CitizenNavigate;
}) {
  const {city} = snapshot;
  const reading = displayedReading(snapshot);
  const estimate = reading?.source === "OPEN_METEO_CAMS";
  const severity = reading ? aqiBand(reading.aqi) : undefined;
  const geography = [region, province].filter(value => value && value !== city.name).join(" · ");
  const sourceHref = reading?.source === "WAQI"
    ? reading.station_id ? `https://aqicn.org/station/@${encodeURIComponent(reading.station_id)}/` : "https://aqicn.org/api/"
    : estimate ? "https://open-meteo.com/en/docs/air-quality-api" : "https://hawanama-dashboard.web.app/about/";
  const gaugeColor = severity ? `color-mix(in srgb, ${severity.color} 72%, white)` : "#7cc7b5";

  return <section className="monitor-report" aria-labelledby="city-observation-title">
    <div className="monitor-report-content">
      <div className="monitor-city-identity">
        <div>
          <h2 id="city-observation-title" tabIndex={-1}>{city.name}</h2>
          {geography && <p>{geography}</p>}
        </div>
        {saved !== undefined && <button type="button" className="secondary" disabled={busy} onClick={onSave}>
          {busy ? "Saving…" : saved ? "Remove saved city" : "Save city"}
        </button>}
      </div>
      {reading ? <>
        <div className="monitor-aqi-row">
          <p className="monitor-aqi"><strong>{reading.aqi}</strong> <span>US AQI</span></p>
          <MonitorAqiGauge aqi={reading.aqi} color={gaugeColor} />
        </div>
        {severity && <p className="monitor-category">
          <span aria-hidden="true" style={{color: severity.color}} />{severity.label}
        </p>}
        {comparableChange && <p className="monitor-change">
          <span aria-hidden="true">{comparableChange.delta > 0 ? "▲" : comparableChange.delta < 0 ? "▼" : "•"}</span>
          <span>
            {comparableChange.delta > 0 ? "+" : ""}{formatDelta(comparableChange.delta)} US AQI ·{" "}
            {comparableChange.is24Hour ? "vs 24h earlier" : `vs ${comparableChange.elapsedHours}h earlier`}
          </span>
        </p>}
        <MonitorAqiScale aqi={reading.aqi} />
        <p className="monitor-provenance">
          <strong>{freshnessLabel(snapshot)}</strong> · <a href={sourceHref}>{sourceLabel(reading.source)}</a>
        </p>
        <p className="monitor-time">{estimate ? "Model valid time" : "Observed"} <time dateTime={reading.recorded_at}>
          {timestamp(reading.recorded_at)}
        </time></p>
        {estimate && <p className="monitor-time">CAMS area estimate from an approximately 45 km model grid.</p>}
        {estimate && snapshot.observation && <p className="monitor-time">
          Last measured AQI {snapshot.observation.aqi} · {sourceLabel(snapshot.observation.source)} ·{" "}
          <time dateTime={snapshot.observation.recorded_at}>{timestamp(snapshot.observation.recorded_at)}</time>
        </p>}
        {reading.fetched_at && <details className="monitor-source-detail">
          <summary>Fetch time</summary>
          <p><time dateTime={reading.fetched_at}>{timestamp(reading.fetched_at)}</time></p>
        </details>}
      </> : <p className="monitor-empty-reading">No reading available for this city.</p>}
      <div className="monitor-actions">
        {city.latitude !== null && city.longitude !== null && <a href={href("/map", city.id)}
          onClick={event => navigateLink(event, () => navigate("/map", city.id))}>View on map</a>}
        <a href={href("/compare", city.id)}
          onClick={event => navigateLink(event, () => navigate("/compare", city.id))}>Compare</a>
        <a href={href("/alerts", city.id)}
          onClick={event => navigateLink(event, () => navigate("/alerts", city.id))}>Set an alert</a>
        <a href={href("/reports", city.id)}
          onClick={event => navigateLink(event, () => navigate("/reports", city.id))}>Report an incident</a>
      </div>
    </div>
    <CityArtwork city={city} region={region} province={province} />
  </section>;
}

function MonitorCityList({cities, selected, regions, onChoose, navigate}: {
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

function Pollutants({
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
  const [revision, setRevision] = useMonitoringRefresh(location.allowed && ["/monitor", "/catalogue", "/compare", "/map"].includes(location.path));
  const [savedRevision, setSavedRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [monitorMetric, setMonitorMetric] = useState<MetricKey>("aqi");
  const [monitorChange, setMonitorChange] = useState<{cityId: number; series: HistorySeries; change: ComparableChange | null} | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cityDetail = useRef<HTMLDivElement>(null);
  const lastMonitorCity = useRef<number>(undefined);
  const handleAqiChangeSummary = useCallback((info: {cityId: number; series: HistorySeries; change: ComparableChange | null}) => {
    setMonitorChange(prev =>
      prev && prev.cityId === info.cityId && prev.series === info.series &&
      prev.change?.delta === info.change?.delta && prev.change?.elapsedHours === info.change?.elapsedHours &&
      prev.change?.is24Hour === info.change?.is24Hour && prev.change?.previousTime === info.change?.previousTime
        ? prev : info
    );
  }, []);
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
  const selectedRegion = regions.data?.find(region => region.id === selected?.city.region_id);
  const selectedProvince = provinces.data?.find(province => province.id === selectedRegion?.province_id);
  const cityOptions = useMemo(() => catalogue.data?.map(item => item.city) ?? [], [catalogue.data]);
  const saved = selected && favorites.data ? favorites.data.some(city => city.id === selected.city.id) : undefined;
  const selectedSeries: HistorySeries = selected?.display_kind === "estimate" ? "estimated"
    : selected?.observation?.source === "PAQI_HAWANAMA" ? "hawanama" : "observed";
  const matchedChange = selected && monitorChange && monitorChange.cityId === selected.city.id && monitorChange.series === selectedSeries
    ? monitorChange.change : null;

  useEffect(() => {
    setMonitorMetric("aqi");
  }, [selected?.city.id]);

  useEffect(() => {
    if (window.location.pathname === "/") {
      window.history.replaceState(null, "", "/monitor" + window.location.search);
    }
    const changed = () => { setLocation(readLocation()); setMenuOpen(false); setNotice(""); setSaveError(""); };
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);

  useEffect(() => {
    if (!location.allowed || location.path !== "/monitor") return;
    if (selected) {
      lastMonitorCity.current = selected.city.id;
      return;
    }
    if (location.city !== undefined || favorites.loading || !catalogue.data?.length) return;
    const initial = defaultMonitorCity(catalogue.data, favorites.data, lastMonitorCity.current);
    const target = new URL(window.location.href);
    target.searchParams.set("city", String(initial.city.id));
    window.history.replaceState(window.history.state, "", target);
    setLocation(readLocation());
  }, [catalogue.data, favorites.data, favorites.loading, location.allowed, location.city, location.path, selected]);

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

  function openCity(id: number) {
    navigate("/monitor", id);
    requestAnimationFrame(() => {
      cityDetail.current?.querySelector<HTMLElement>("#city-observation-title")?.focus({preventScroll: true});
    });
  }

  async function toggleFavorite(city: City) {
    if (!favorites.data || busy) return;
    const saved = favorites.data.some(item => item.id === city.id);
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

  const monitoring = location.allowed && (location.path === "/monitor" || location.path === "/map" || location.path === "/compare" || location.path === "/catalogue");
  const workflow = location.allowed && (location.path === "/alerts" || location.path === "/reports" || location.path === "/reports/status" || location.path === "/feedback" || location.path === "/profile");
  const workflowNeedsCities = location.path === "/reports" || location.path === "/reports/status" || location.path === "/alerts";
  const primaryPages: readonly CitizenPath[] = ["/monitor", "/catalogue", "/map", "/compare", "/favorites"];
  const renderNavigation = (paths: readonly CitizenPath[]) => paths.map(path =>
    <li key={path}><a href={path} aria-current={location.allowed && location.path === path ? "page" : undefined}
      onClick={event => navigateLink(event, () => navigate(path))}>{pages[path]}</a></li>);
  const workspacePages = (Object.keys(pages) as CitizenPath[]).filter(path => !primaryPages.includes(path));
  return <div className="citizen-shell">
    <a className="citizen-skip" href="#citizen-main">Skip to content</a>
    <PortalHeader homeHref="/monitor" onHome={event => navigateLink(event, () => navigate("/monitor"))}
      accountName={profile.name} onSignOut={onSignOut} navigationLabel="Citizen navigation"
      menuOpen={menuOpen} onMenuChange={setMenuOpen} scope="Citizen portal"
      primaryNav={renderNavigation(primaryPages)} secondaryNav={renderNavigation(workspacePages)} />
    <div className="citizen-layout">
      <main className="citizen-main" id="citizen-main" tabIndex={-1}>
        <div className="citizen-page-heading"><h1 ref={heading} tabIndex={-1}>{pageTitle}</h1>
          {location.allowed && location.path === "/monitor" && <div className="monitor-controls">
            {!catalogue.error && <button type="button" className="secondary" disabled={catalogue.refreshing}
              onClick={() => setRevision(value => value + 1)}>Refresh data</button>}
            {cityOptions.length > 0 && <CityPicker cities={cityOptions} regions={regions.data ?? []}
              selected={selected?.city} onChoose={openCity} />}
            <a href="/catalogue" onClick={event => navigateLink(event, () => navigate("/catalogue"))}>All cities</a>
          </div>}
        </div>
        {catalogue.stale && catalogue.updated && <p role="status" className="citizen-notice">
          Refresh failed. Showing the last successful city update from {timestamp(new Date(catalogue.updated).toISOString())}.
        </p>}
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
        {location.allowed && (location.path === "/monitor" || location.path === "/map" || location.path === "/favorites" || location.path === "/catalogue") && favorites.error &&
          <p className="citizen-notice" role="alert">Couldn’t load saved cities.{" "}
            <button className="secondary" onClick={() => setSavedRevision(value => value + 1)}>Try again</button></p>}
        {location.allowed && location.path === "/monitor" && catalogue.data && catalogue.data.length > 0 && <>
          {selected ? <div ref={cityDetail} className="monitor-city-detail">
            <ObservationPanel snapshot={selected} region={selectedRegion?.name} province={selectedProvince?.name}
              saved={saved} busy={busy} comparableChange={matchedChange} navigate={navigate} onSave={() => void toggleFavorite(selected.city)} />
            <div className="monitor-support">
              <div className="monitor-history-column">
                <Suspense fallback={<p role="status">Loading AQI history.</p>}>
                  <CityHistory city={selected.city} api={api} revision={revision} monitor
                    initialSeries={selectedSeries} selectedMetric={monitorMetric}
                    onMetricChange={setMonitorMetric} onAqiChangeSummary={handleAqiChangeSummary} key={selected.city.id} />
                </Suspense>
                <Pollutants snapshot={selected} activeMetric={monitorMetric} onInspectMetric={setMonitorMetric} />
              </div>
              <MonitorCityList cities={catalogue.data} selected={selected.city} regions={regions.data ?? []}
                onChoose={openCity} navigate={navigate} />
            </div>
            <Suspense fallback={<p role="status">Loading forecast.</p>}>
              <CityForecast
                city={selected.city}
                api={api}
                revision={revision}
                headlineSource={displayedReading(selected)?.source}
              />
            </Suspense>
          </div> : location.city ? <p className="citizen-notice">That city is unavailable. Choose another city.</p> : null}
        </>}
        {location.allowed && location.path === "/catalogue" && catalogue.data && <CityDirectory
          api={api} cities={catalogue.data} regions={regions.data ?? []} provinces={provinces.data ?? []}
          detailPath="/monitor" revision={revision} favorites={{cities: favorites.data, busy, toggle: toggleFavorite}} />}
        {location.allowed && location.path === "/map" && Boolean(catalogue.data?.length) && <MonitoringMap
          cities={catalogue.data!} selected={selected?.city.id} regions={regions.data ?? []}
          provinces={provinces.data ?? []} api={api} revision={revision}
          favorites={favorites.data} busy={busy} onToggleFavorite={city => void toggleFavorite(city)}
          navigate={navigate} />}
        {location.allowed && location.path === "/compare" && Boolean(cityOptions.length) && <Suspense fallback={<p role="status">Loading comparison…</p>}>
          <CityComparison key={location.city} api={api} cityOptions={cityOptions} regions={regions.data} initialCityId={location.city} />
        </Suspense>}
        {location.allowed && location.path === "/favorites" && favorites.loading && <p role="status">Loading favorites…</p>}
        {location.allowed && location.path === "/favorites" && favorites.data && <section className="citizen-panel" aria-label="Saved cities">
          {favorites.data.length === 0 ? <p>No saved cities.{" "}
            <a href="/monitor" onClick={event => navigateLink(event, () => navigate("/monitor"))}>Find a city</a></p>
            : <ul className="citizen-city-list">{favorites.data.map(city => {
              const item = catalogue.data?.find(snapshot => snapshot.city.id === city.id);
              const reading = item && displayedReading(item);
              return <li key={city.id}>
                <div>
                  <a href={href("/monitor", city.id)}
                    onClick={event => navigateLink(event, () => navigate("/monitor", city.id))}>{city.name}</a>
                  {item && <span style={{marginLeft: 10}}>{reading ? `AQI ${Math.round(reading.aqi)} · ${freshnessLabel(item)}` : freshnessLabel(item)}</span>}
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
