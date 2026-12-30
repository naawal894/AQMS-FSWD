import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { City, Province, Region, RequestApi, Snapshot } from "./api";
import { aqiBands } from "./citizen-data";
import { CityDetailDrawer } from "./city-detail-drawer";
import { CityCards } from "./coverage";
import type { CitizenNavigate } from "./citizen-routing";
import { CityPicker } from "./city-picker";

const CitizenMap = lazy(() => import("./citizen-map"));

export function MonitoringMap({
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
