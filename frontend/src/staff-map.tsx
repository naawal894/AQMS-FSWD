import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBands } from "./citizen-data";
import { CityDetailDrawer } from "./city-detail-drawer";
import { CityCards } from "./coverage";

export const CitizenMap = lazy(() => import("./citizen-map"));

export function StaffMapSection({
  cities,
  regions,
  provinces,
  scopeBadge,
  overviewPath,
  selectedCityId,
  onSelectCity,
  api,
  revision,
  navigate,
}: {
  cities: Snapshot[];
  regions: Region[];
  provinces: Province[];
  scopeBadge: string;
  overviewPath: string;
  selectedCityId?: number;
  onSelectCity: (id: number | undefined) => void;
  api: RequestApi;
  revision: number;
  navigate: (path: string) => void;
}) {
  const [provinceFilter, setProvinceFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "measured" | "estimate">("all");
  const [resetSignal, setResetSignal] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const regionProvince = useMemo(() => new Map(regions.map(r => [r.id, r.province_id])), [regions]);
  const scopedProvinces = useMemo(() => {
    const ids = new Set(cities.map(c => regionProvince.get(c.city.region_id)).filter((v): v is number => v !== undefined));
    return provinces.filter(p => ids.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [cities, provinces, regionProvince]);

  const visibleCities = useMemo(() => cities.filter(item => {
    if (provinceFilter && String(regionProvince.get(item.city.region_id) ?? "") !== provinceFilter) return false;
    if (sourceFilter === "measured") return item.display_kind !== "estimate" && Boolean(item.observation);
    if (sourceFilter === "estimate") return item.display_kind === "estimate";
    return true;
  }), [cities, provinceFilter, sourceFilter, regionProvince]);

  const measuredCount = visibleCities.filter(item => item.display_kind !== "estimate" && Boolean(item.observation)).length;
  const estimateCount = visibleCities.filter(item => item.display_kind === "estimate").length;
  const selectedProvince = scopedProvinces.find(p => String(p.id) === provinceFilter);
  const selectedSnapshot = visibleCities.find(item => item.city.id === selectedCityId);
  const selectedRegion = regions.find(r => r.id === selectedSnapshot?.city.region_id);
  const selectedProvinceName = provinces.find(p => p.id === selectedRegion?.province_id)?.name;

  useEffect(() => {
    if (!expanded || selectedSnapshot) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, selectedSnapshot]);

  function handleReset() {
    onSelectCity(undefined);
    setProvinceFilter("");
    setSourceFilter("all");
    setResetSignal(value => value + 1);
  }

  return <section className="citizen-panel citizen-map-panel">
    <div className="citizen-section-heading">
      <h2>Monitored cities ({scopeBadge})</h2>
      <p className="map-summary" role="status">
        Showing {visibleCities.length} {visibleCities.length === 1 ? "city" : "cities"} · {measuredCount} measured · {estimateCount} {estimateCount === 1 ? "estimate" : "estimates"}
      </p>
    </div>
    <div className="map-toolbar" role="search" aria-label="Staff map filters">
      <div className="map-filter-field">
        <label htmlFor="staff-map-city-jump">City</label>
        <select
          id="staff-map-city-jump"
          value={selectedCityId ? String(selectedCityId) : ""}
          onChange={event => {
            const id = Number(event.target.value);
            if (!visibleCities.some(item => item.city.id === id)) {
              setProvinceFilter("");
              setSourceFilter("all");
            }
            onSelectCity(Number.isSafeInteger(id) && id > 0 ? id : undefined);
          }}
        >
          <option value="">All scoped cities</option>
          {cities.slice().sort((a, b) => a.city.name.localeCompare(b.city.name)).map(item => (
            <option key={item.city.id} value={String(item.city.id)}>{item.city.name}</option>
          ))}
        </select>
      </div>
      <button type="button" className="map-filter-toggle secondary" aria-expanded={filtersOpen}
        aria-controls="map-options" onClick={() => setFiltersOpen(open => !open)}>
        Filters{provinceFilter || sourceFilter !== "all" ? " · active" : ""}
      </button>
      <div id="map-options" data-open={filtersOpen}>
      {scopedProvinces.length > 1 && (
        <div className="map-filter-field">
          <label htmlFor="staff-map-province-filter">Province or territory</label>
          <select
            id="staff-map-province-filter"
            value={provinceFilter}
            onChange={event => {
              setProvinceFilter(event.target.value);
              if (!event.target.value) setResetSignal(value => value + 1);
            }}
          >
            <option value="">All authorized areas</option>
            {scopedProvinces.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
          </select>
        </div>
      )}
      <div className="map-filter-field">
        <label htmlFor="staff-map-source-filter">Data source</label>
        <select
          id="staff-map-source-filter"
          value={sourceFilter}
          onChange={event => setSourceFilter(event.target.value as "all" | "measured" | "estimate")}
        >
          <option value="all">All sources</option>
          <option value="measured">Measured stations</option>
          <option value="estimate">Model estimates</option>
        </select>
      </div>
      </div>
      <div className="map-toolbar-actions">
        <button type="button" className="secondary" onClick={handleReset}>Reset view</button>
        <button type="button" className="secondary" aria-pressed={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? "Collapse map" : "Expand map"}
        </button>
      </div>
    </div>
    <div className={selectedSnapshot ? "map-workspace has-drawer" : "map-workspace"}>
      <div className="map-canvas-wrap">
        <Suspense fallback={<p role="status">Loading city map…</p>}>
          <CitizenMap
            fitCities={overviewPath !== "/admin"}
            cities={visibleCities}
            selected={selectedCityId}
            onSelect={onSelectCity}
            focusProvince={selectedProvince?.name ?? null}
            resetSignal={resetSignal}
            expanded={expanded}
            suppressPopup
          />
        </Suspense>
      </div>
      {selectedSnapshot && (
        <CityDetailDrawer
          snapshot={selectedSnapshot}
          region={selectedRegion?.name}
          province={selectedProvinceName}
          api={api}
          revision={revision}
          onClose={() => onSelectCity(undefined)}
          customActions={[
            {
              label: "Inspect in overview",
              href: `${overviewPath}?city=${selectedSnapshot.city.id}`,
              onClick: () => navigate(`${overviewPath}?city=${selectedSnapshot.city.id}`),
            },
            {
              label: "Compare",
              href: `/compare?city=${selectedSnapshot.city.id}`,
              onClick: () => navigate(`/compare?city=${selectedSnapshot.city.id}`),
            },
          ]}
        />
      )}
    </div>
    <details style={{marginTop: 10}}>
      <summary>AQI map legend</summary>
      <ul className="citizen-series-key">
        {aqiBands.map(band => <li key={band.label}><span style={{backgroundColor: band.color}} />{band.label}</li>)}
        <li>Dashed outline · Estimate or last measurement</li>
        <li>Hollow marker · No reading</li>
        <li><span style={{backgroundColor: "transparent", borderBottom: "2px dashed #0f4c3f", borderRadius: 0}} />Administered territory boundary (AJK &amp; Gilgit-Baltistan)</li>
        <li><span style={{backgroundColor: "transparent", borderBottom: "2px dashed #8c4a27", borderRadius: 0}} />Disputed boundary / Line of Control</li>
      </ul>
    </details>
    <CityCards cities={visibleCities} selected={selectedCityId} onSelect={onSelectCity} />
  </section>;
}
