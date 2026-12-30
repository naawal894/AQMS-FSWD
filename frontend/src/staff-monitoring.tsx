import { Suspense, useEffect, useMemo, useState } from "react";
import { timestamp } from "./api";
import type { Profile, Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, displayedReading, freshnessLabel, sourceLabel } from "./citizen-data";
import { CityCards } from "./coverage";
import { syncQueryParam, navClick } from "./staff-navigation";
import { CitizenMap } from "./staff-map";
import { PipelineStatus } from "./pipeline-status";
import { CityHistory, CityForecast } from "./lazy-city-trends";

export function OverviewMonitoring({api, cities, regions, provinces, profile, revision, navigate}: {
  api: RequestApi;
  cities: Snapshot[];
  regions: Region[];
  provinces: Province[];
  profile: Profile;
  revision: number;
  navigate: (path: string) => void;
}) {
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const filteredCities = useMemo(() => {
    if (regionFilter === "all") return cities;
    return cities.filter(c => String(c.city.region_id) === regionFilter);
  }, [cities, regionFilter]);

  const [selectedCityId, setSelectedCityId] = useState<number | undefined>(() => {
    const queryCity = Number(new URLSearchParams(window.location.search).get("city"));
    if (Number.isSafeInteger(queryCity) && queryCity > 0) return queryCity;
    return undefined;
  });

  useEffect(() => {
    if (selectedCityId !== undefined && !filteredCities.some(c => c.city.id === selectedCityId)) {
      setSelectedCityId(undefined);
    }
  }, [filteredCities, selectedCityId]);

  useEffect(() => {
    syncQueryParam("city", selectedCityId ? String(selectedCityId) : null);
  }, [selectedCityId]);

  const recentCount = cities.filter(c => c.display_kind !== "estimate" && c.freshness === "recent").length;
  const cachedCount = cities.filter(c => c.display_kind !== "estimate" && c.freshness === "cached").length;
  const estimatedCount = cities.filter(c => c.display_kind === "estimate").length;
  const selectedSnapshot = filteredCities.find(c => c.city.id === selectedCityId) ?? filteredCities[0];
  const selectedCity = selectedSnapshot?.city;

  const scopeTitle = profile.role === "super_admin"
    ? "National supported coverage (Pakistan)"
    : profile.role === "provincial_admin"
      ? `${provinces[0]?.name ?? "Assigned province"} coverage`
      : `${regions[0]?.name ?? "Assigned region"} coverage`;

  return <div style={{display: "grid", gap: 20}}>
    <div className="civic-metrics">
      <section className="citizen-panel">
        <p className="citizen-note">Monitored cities ({scopeTitle})</p>
        <p className="civic-metric-value">{cities.length}</p>
        <p className="citizen-note">{provinces.length} province(s) · {regions.length} region(s)</p>
      </section>
      <section className="citizen-panel">
        <p className="citizen-note">Recent observations</p>
        <p className="civic-metric-value">{recentCount}</p>
        <p className="citizen-note">Recent monitor-based readings</p>
      </section>
      <section className="citizen-panel">
        <p className="citizen-note">Cached observations</p>
        <p className="civic-metric-value">{cachedCount}</p>
        <p className="citizen-note">Last reported measured readings</p>
      </section>
      <section className="citizen-panel">
        <p className="citizen-note">Model estimates</p>
        <p className="civic-metric-value">{estimatedCount}</p>
        <p className="citizen-note">Current CAMS values where measurements are missing</p>
      </section>
    </div>

    <div className="civic-split-grid">
      <section className="citizen-panel" aria-label="Scoped city observations">
        <div className="citizen-section-heading">
          <h2>Monitored city catalogue</h2>
          {regions.length > 1 && (
            <label className="citizen-range">Region
              <select value={regionFilter} onChange={e => setRegionFilter(e.target.value)}>
                <option value="all">All scoped regions</option>
                {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="civic-table-wrap">
          <table className="civic-table">
            <caption>{scopeTitle} — Latest observations and estimates</caption>
            <thead>
              <tr>
                <th scope="col">City</th>
                <th scope="col">Region</th>
                <th scope="col" className="num">AQI</th>
                <th scope="col">Freshness</th>
                <th scope="col">Data time (PKT)</th>
              </tr>
            </thead>
            <tbody>
              {filteredCities.map(item => {
                const reading = displayedReading(item);
                const band = reading ? aqiBand(reading.aqi) : undefined;
                return <tr key={item.city.id} className={item.city.id === selectedCityId ? "is-selected" : undefined}>
                  <td>
                    <button type="button" className="secondary civic-city-button"
                      onClick={() => setSelectedCityId(item.city.id)}>
                      {item.city.name}
                    </button>
                  </td>
                  <td>{regions.find(r => r.id === item.city.region_id)?.name ?? `Region #${item.city.region_id}`}</td>
                  <td className="num">
                    {reading ? <strong style={{color: band?.color}}>{reading.aqi} ({band?.label})</strong> : "—"}
                  </td>
                  <td>{freshnessLabel(item)}</td>
                  <td>{reading ? <>{timestamp(reading.recorded_at)}<br />{sourceLabel(reading.source)}</> : "No reading"}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="citizen-panel" aria-label="Scoped map preview">
        <div className="citizen-section-heading">
          <h2>Monitored cities map</h2>
          <div className="civic-inline-actions">
            <a href="/map" onClick={e => navClick(e, () => navigate("/map"))}>Full map</a>
            <a href="/compare" onClick={e => navClick(e, () => navigate("/compare"))}>Compare cities</a>
          </div>
        </div>
        <Suspense fallback={<p role="status">Loading map…</p>}>
          <CitizenMap fitCities={profile.role !== "super_admin" || regionFilter !== "all"} cities={filteredCities} selected={selectedCityId} onSelect={setSelectedCityId} />
        </Suspense>
      </section>
    </div>

    <CityCards cities={filteredCities} selected={selectedCityId} onSelect={setSelectedCityId} />
    {selectedCity && <PipelineStatus cityId={selectedCity.id} api={api} revision={revision} />}
    {selectedCity && (
      <div className="civic-split-grid">
        <Suspense fallback={<p role="status">Loading history…</p>}>
          <CityHistory city={selectedCity} api={api} revision={revision} key={selectedCity.id}
            initialSeries={selectedSnapshot?.display_kind === "estimate" ? "estimated" :
              selectedSnapshot?.observation?.source === "PAQI_HAWANAMA" ? "hawanama" : "observed"} />
        </Suspense>
        <Suspense fallback={<p role="status">Loading forecast…</p>}>
          <CityForecast
            city={selectedCity}
            api={api}
            revision={revision}
            headlineSource={selectedSnapshot ? displayedReading(selectedSnapshot)?.source : undefined}
          />
        </Suspense>
      </div>
    )}
  </div>;
}
