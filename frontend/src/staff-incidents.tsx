import { StatusBadge } from "./portal-routes";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, timestamp } from "./api";
import type { RequestApi, Snapshot } from "./api";
import { readQueryStatus, syncQueryParam } from "./staff-navigation";
import type { IncidentRecord } from "./staff-records";

const INCIDENT_FILTERS = ["pending", "investigating", "resolved", "all"] as const;

export function RegionalIncidentInbox({api, cities, revision}: {
  api: RequestApi; cities: Snapshot[]; revision: number;
}) {
  const [statusFilter, setStatusFilter] = useState<string>(() => readQueryStatus(INCIDENT_FILTERS, "pending"));
  const [items, setItems] = useState<IncidentRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmResolveId, setConfirmResolveId] = useState<number | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const fetchPage = useCallback(async (signal?: AbortSignal, beforeId?: number) => {
    const params = new URLSearchParams({limit: "25"});
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (beforeId) params.set("before_id", String(beforeId));
    return api<IncidentRecord[]>(`/incidents?${params.toString()}`, {signal});
  }, [api, statusFilter]);

  useEffect(() => {
    syncQueryParam("status", statusFilter);
  }, [statusFilter]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetchPage(controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      setItems(rows);
      setHasMore(rows.length === 25);
      setSelectedId(prev => (prev !== null && rows.some(r => r.id === prev) ? prev : null));
    }).catch((err: Error) => {
      if (!controller.signal.aborted) setError(err.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [fetchPage, reloadToken, revision]);

  async function loadMore() {
    if (!items.length || busy) return;
    setBusy(true);
    try {
      const next = await fetchPage(undefined, items[items.length - 1].id);
      setItems(prev => [...prev, ...next]);
      setHasMore(next.length === 25);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load more incidents.");
    } finally {
      setBusy(false);
    }
  }

  async function transition(incidentId: number, target: "investigating" | "resolved") {
    setBusy(true); setError(""); setNotice("");
    try {
      const updated = await api<IncidentRecord>(`/incidents/${incidentId}/status`, {
        method: "PATCH", body: JSON.stringify({status: target}),
      });
      setConfirmResolveId(null);
      setNotice(`Report #${updated.id} marked ${updated.status}.`);
      setReloadToken(v => v + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("That report’s status changed concurrently. Reloaded the latest status.");
        setConfirmResolveId(null);
        setReloadToken(v => v + 1);
      } else {
        setError(err instanceof Error ? err.message : "Couldn’t update status.");
      }
    } finally {
      setBusy(false);
    }
  }

  const detailHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selectedId !== null) detailHeading.current?.focus();
  }, [selectedId]);

  const selected = items.find(item => item.id === selectedId) ?? null;
  const cityName = (cityId: number) => cities.find(c => c.city.id === cityId)?.city.name ?? `City #${cityId}`;

  return <div className="civic-split-grid">
    <section className="citizen-panel" aria-label="Assigned incident reports" aria-busy={loading}>
      <div className="citizen-section-heading">
        <h2>Assigned region incidents</h2>
        <label className="citizen-range">Status
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setConfirmResolveId(null); }}>
            <option value="pending">Pending</option>
            <option value="investigating">Investigating</option>
            <option value="resolved">Resolved</option>
            <option value="all">All statuses</option>
          </select>
        </label>
      </div>
      {error && <p className="civic-alert-error" role="alert">{error}</p>}
      {notice && <p className="civic-alert-ok" role="status">{notice}</p>}
      {loading && <p role="status">Loading incident inbox…</p>}
      {!loading && items.length === 0 && <p className="citizen-note">No incident reports match the selected status in your assigned region.</p>}
      {items.length > 0 && <div className="civic-table-wrap">
        <table className="civic-table">
          <caption>Assigned region citizen reports</caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">City</th>
              <th scope="col">Submitted (PKT)</th>
              <th scope="col">Status</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {items.map(item => <tr key={item.id} className={item.id === selected?.id ? "is-selected" : undefined}>
              <td>#{item.id}</td>
              <td>{cityName(item.city_id)}</td>
              <td>{timestamp(item.created_at)}</td>
              <td><StatusBadge status={item.status} /></td>
              <td><button type="button" className="secondary" onClick={() => { setSelectedId(selectedId === item.id ? null : item.id); setConfirmResolveId(null); }}>{selectedId === item.id ? "Close" : "Review"}</button></td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      {hasMore && <div style={{marginTop: 12}}>
        <button type="button" className="secondary" disabled={busy} onClick={() => void loadMore()}>Load more</button>
      </div>}
    </section>

    <section className="citizen-panel" aria-label="Incident detail">
      <h2 ref={detailHeading} tabIndex={-1}>{selected ? `Report #${selected.id}` : "Select a report"}</h2>
      {!selected && <p className="citizen-note">Select an incident report from the inbox to inspect details and update its investigation state.</p>}
      {selected && <>
        <p style={{marginTop: 8}}><StatusBadge status={selected.status} /> · <strong>{cityName(selected.city_id)}</strong></p>
        <dl style={{display: "grid", gap: 8, margin: "12px 0"}}>
          <div><dt className="citizen-note">Submitted</dt><dd>{timestamp(selected.created_at)}</dd></div>
          {selected.updated_at && <div><dt className="citizen-note">Last updated</dt><dd>{timestamp(selected.updated_at)}</dd></div>}
          {selected.latitude !== null && selected.longitude !== null && (
            <div><dt className="citizen-note">Reported coordinates</dt><dd>{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}</dd></div>
          )}
        </dl>
        <p className="staff-note-box">
          {selected.description}
        </p>
        <div style={{marginTop: 16}}>
          {selected.status === "pending" && (
            <button disabled={busy} onClick={() => void transition(selected.id, "investigating")}>
              Start investigation
            </button>
          )}
          {selected.status === "investigating" && confirmResolveId !== selected.id && (
            <button disabled={busy} onClick={() => setConfirmResolveId(selected.id)}>
              Resolve incident
            </button>
          )}
          {selected.status === "investigating" && confirmResolveId === selected.id && (
            <div className="civic-confirm-box" role="region" aria-label="Confirm incident resolution">
              <p><strong>Confirm final resolution for Report #{selected.id}?</strong> Resolved incidents cannot be reopened.</p>
              <div className="civic-inline-actions" style={{marginTop: 8}}>
                <button disabled={busy} onClick={() => void transition(selected.id, "resolved")}>Confirm resolve</button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmResolveId(null)}>Cancel</button>
              </div>
            </div>
          )}
          {selected.status === "resolved" && <p className="citizen-note">This incident has reached its final Resolved state.</p>}
        </div>
      </>}
    </section>
  </div>;
}
