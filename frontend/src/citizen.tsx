import { CityHistory, CityForecast, CityComparison } from "./lazy-city-trends";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiError, request, timestamp } from "./api";
import type { City, Profile, Province, Region, RequestApi, Snapshot } from "./api";
import { displayedReading, useMonitoringRefresh, useResource } from "./citizen-data";
import type { ComparableChange, HistorySeries, MetricKey } from "./analytics/statistics";
import { CityDirectory } from "./city-directory";
import { CitizenHeader } from "./citizen-header";
import type { WorkflowPage, CitizenNavigate } from "./citizen-routing";
import { readLocation, pages, href, navigateLink } from "./citizen-routing";
import { defaultMonitorCity, CityPicker } from "./city-picker";
import { ObservationPanel } from "./monitor-observation";
import { Pollutants } from "./monitor-pollutants";
import { MonitorCityList } from "./monitor-city-list";
import { MonitoringMap } from "./citizen-map-page";
import { SavedCities } from "./saved-cities";
import "./citizen.css";
import "./monitor.css";

export type { CitizenPath, WorkflowPage, CitizenNavigate } from "./citizen-routing";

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
  return <div className="citizen-shell">
    <a className="citizen-skip" href="#citizen-main">Skip to content</a>
    <CitizenHeader location={location} navigate={navigate} profileName={profile.name}
      onSignOut={onSignOut} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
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
        {location.allowed && location.path === "/favorites" && favorites.data && <SavedCities
          cities={favorites.data} catalogue={catalogue.data} busy={busy}
          navigate={navigate} onRemove={removeFavoriteCity} />}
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
