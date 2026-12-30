import { StatusBadge } from "./portal-routes";
import { useMemo, useState } from "react";
import { timestamp } from "./api";
import type { Region, RequestApi, Snapshot } from "./api";
import { useResource } from "./citizen-data";
import type { IncidentRecord } from "./staff-records";

type IncidentSummary = { region_id: number; status: string; count: number };

export function IncidentSummaryTable({api, cities, regions, scopeLabel, revision}: {
  api: RequestApi; cities: Snapshot[]; regions: Region[]; scopeLabel: string; revision: number;
}) {
  const summary = useResource<IncidentSummary[]>(api, "/incidents/summary", revision);
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [detailRegion, setDetailRegion] = useState<Region | null>(null);
  const [cursors, setCursors] = useState<number[]>([]);
  const cursor = cursors.at(-1);
  const reports = useResource<IncidentRecord[]>(api, detailRegion
    ? `/incidents?region_id=${detailRegion.id}&limit=21${cursor ? `&before_id=${cursor}` : ""}` : null, revision);
  const statuses = ["pending", "investigating", "resolved"] as const;

  const visibleRegions = useMemo(() => {
    if (regionFilter === "all") return regions;
    return regions.filter(r => String(r.id) === regionFilter);
  }, [regions, regionFilter]);

  const countFor = (regionId: number, status: string) =>
    summary.data?.find(row => row.region_id === regionId && row.status === status)?.count ?? 0;

  return <section className="citizen-panel" aria-label="Incident summary by region" aria-busy={summary.loading}>
    <div className="citizen-section-heading">
      <div>
        <h2>Incident summary by region</h2>
        <p className="citizen-note">Period: All recorded incidents · {scopeLabel}</p>
      </div>
      {regions.length > 1 && (
        <label className="citizen-range">Region
          <select value={regionFilter} onChange={e => { setRegionFilter(e.target.value); setDetailRegion(null); }}>
            <option value="all">All scoped regions</option>
            {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
          </select>
        </label>
      )}
    </div>
    {summary.loading && <p role="status">Loading incident summary…</p>}
    {summary.error && <p className="civic-alert-error" role="alert">Couldn’t load incident aggregates.</p>}
    {summary.data && (
      <div className="civic-table-wrap">
        <table className="civic-table">
          <caption>{scopeLabel} — All recorded incidents by region and status</caption>
          <thead>
            <tr>
              <th scope="col">Region</th>
              {statuses.map(st => <th key={st} scope="col" className="num" style={{textTransform: "capitalize"}}>{st}</th>)}
              <th scope="col" className="num">Total</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleRegions.map(region => {
              const p = countFor(region.id, "pending");
              const i = countFor(region.id, "investigating");
              const r = countFor(region.id, "resolved");
              const total = p + i + r;
              const isOpen = detailRegion?.id === region.id;
              return <tr key={region.id} className={isOpen ? "is-selected" : undefined}>
                <td><strong>{region.name}</strong></td>
                <td className="num">{p}</td>
                <td className="num">{i}</td>
                <td className="num">{r}</td>
                <td className="num"><strong>{total}</strong></td>
                <td>{total > 0 ? <button type="button" className="secondary" onClick={() => { setDetailRegion(isOpen ? null : region); setCursors([]); }}>{isOpen ? "Close" : "View"}</button> : <span className="citizen-note">—</span>}</td>
              </tr>;
            })}
            {visibleRegions.length === 0 && (
              <tr><td colSpan={6} className="citizen-note">No regions available in this scope.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    )}
    {detailRegion && <section aria-label="Region incident details" style={{marginTop: 14}}>
      <div className="citizen-section-heading">
        <h3>{detailRegion.name} incident details</h3>
        <button type="button" className="secondary" onClick={() => setDetailRegion(null)}>Close details</button>
      </div>
      {reports.loading && <p role="status">Loading reports…</p>}
      {reports.error && <p className="civic-alert-error" role="alert">Could not load reports. Restart the API after pulling updates, then refresh data.</p>}
      {reports.data?.length === 0 && <p className="citizen-note">No incidents on this page.</p>}
      {reports.data?.slice(0, 20).map(report => <details key={report.id} className="staff-note-box">
        <summary>Report #{report.id} · {cities.find(item => item.city.id === report.city_id)?.city.name ?? `City #${report.city_id}`} · <StatusBadge status={report.status} /></summary>
        <p style={{whiteSpace: "pre-wrap", marginTop: 8}}>{report.description}</p>
        <p className="citizen-note">Submitted {timestamp(report.created_at)}{report.updated_at ? ` · Last updated ${timestamp(report.updated_at)}` : ""}</p>
        {report.latitude !== null && report.longitude !== null && <p className="citizen-note">Location: {report.latitude}, {report.longitude}</p>}
      </details>)}
      <div className="civic-inline-actions" style={{marginTop: 10}}>
        {cursors.length > 0 && <button type="button" className="secondary" onClick={() => setCursors(c => c.slice(0, -1))}>Previous reports</button>}
        {reports.data && reports.data.length > 20 && <button type="button" className="secondary" onClick={() => setCursors([...cursors, reports.data![19].id])}>More reports</button>}
      </div>
    </section>}
  </section>;
}
