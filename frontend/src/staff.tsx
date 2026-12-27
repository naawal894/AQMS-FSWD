import { ROLE_LABELS, StatusBadge, isRouteAllowedForRole, defaultLandingForRole } from "./portal-routes";
import { validateForm } from "./input-validation";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, MouseEvent, ReactNode } from "react";
import { ApiError, request, timestamp } from "./api";
import type { Observation, Profile, Province, Region, RequestApi, RoleApplicationRecord, Snapshot } from "./api";
import { aqiBand, aqiBands, displayedReading, freshnessLabel, sourceLabel, useMonitoringRefresh, useResource } from "./citizen-data";

import { CityDetailDrawer } from "./city-detail-drawer";
import { CityDirectory } from "./city-directory";
import { PortalHeader } from "./portal-header";
import { CityCards } from "./coverage";

const Operations = lazy(() => import("./operations"));
const CityHistory = lazy(() => import("./citizen-trends").then(module => ({default: module.CityHistory})));
const CityForecast = lazy(() => import("./citizen-trends").then(module => ({default: module.CityForecast})));
const CityComparison = lazy(() => import("./citizen-trends").then(module => ({default: module.CityComparison})));
const CitizenMap = lazy(() => import("./citizen-map"));

export type IncidentRecord = {
  id: number;
  city_id: number;
  description: string;
  latitude: number | null;
  longitude: number | null;
  status: "pending" | "investigating" | "resolved";
  created_at: string;
  updated_at: string | null;
};

export type RequisitionRecord = {
  id: number;
  region_id: number;
  resource_type: string;
  quantity: number;
  justification: string;
  status: "pending" | "approved" | "denied";
  admin_remark: string | null;
  reviewed_at: string | null;
  reviewed_by: number | null;
  created_at: string;
};

type FeedbackSummary = { region_id: number; count: number; average_rating: number };
type IncidentSummary = { region_id: number; status: string; count: number };
type AdvisoryConfig = { min_aqi: number; freshness_hours: number; generator: string };
type AdvisoryDraft = {
  id: number;
  generator: string;
  city_id: number;
  observed_at: string;
  aqi: number;
  checklist: string[];
  review_required: boolean;
};

const NAV_BY_ROLE: Record<string, [string, string][]> = {
  regional_officer: [
    ["/region/incidents", "Incident inbox"],
    ["/region", "Region overview"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/region/advisories", "Advisories"],
    ["/region/requisitions", "Requisitions"],
    ["/profile", "Profile"],
  ],
  provincial_admin: [
    ["/province", "Province overview"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/province/incidents", "Incident summary"],
    ["/province/requisitions", "Requisitions"],
    ["/profile", "Profile"],
  ],
  super_admin: [
    ["/admin/requisitions", "Review requisitions"],
    ["/admin", "National overview"],
    ["/admin/operations", "Operations"],
    ["/catalogue", "All cities"],
    ["/map", "Map"],
    ["/compare", "Compare"],
    ["/admin/incidents", "Incident summary"],
    ["/admin/accounts", "Accounts"],
    ["/admin/feedback", "Feedback summary"],
    ["/profile", "Profile"],
  ],
};

function navClick(event: MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
  event.preventDefault();
  go();
}

function readQueryStatus(allowed: readonly string[], fallback: string): string {
  const param = new URLSearchParams(window.location.search).get("status");
  return param && allowed.includes(param) ? param : fallback;
}

function syncQueryParam(key: string, value: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(key);
  else params.set(key, value);
  const qs = params.toString();
  const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  if (next !== window.location.pathname + window.location.search) {
    window.history.replaceState(null, "", next);
  }
}

const INCIDENT_FILTERS = ["pending", "investigating", "resolved", "all"] as const;

function RegionalIncidentInbox({api, cities, revision}: {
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

function RegionalAdvisories({api, cities, revision}: {
  api: RequestApi; cities: Snapshot[]; revision: number;
}) {
  const [cityId, setCityId] = useState<number>(cities[0]?.city.id ?? 0);
  const [draft, setDraft] = useState<AdvisoryDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const config = useResource<AdvisoryConfig>(api, "/advisories/config", revision);

  useEffect(() => {
    if (cities.length > 0 && !cities.some(c => c.city.id === cityId)) {
      setCityId(cities[0].city.id);
    }
  }, [cities, cityId]);

  const current = cities.find(c => c.city.id === cityId);
  const cityHistory = useResource<Observation[]>(api,
    current && config.data ? `/cities/${cityId}/history?hours=${config.data.freshness_hours}&series=hawanama` : null, revision);
  const hawanama = cityHistory.data?.at(-1);
  const eligible = Boolean(hawanama && config.data && hawanama.aqi >= config.data.min_aqi);


  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!cityId || busy) return;
    setBusy(true); setError(""); setDraft(null);
    try {
      const created = await api<AdvisoryDraft>("/advisories/generate", {
        method: "POST", body: JSON.stringify({city_id: cityId}),
      });
      setDraft(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t generate advisory draft.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="civic-split-grid">
    <section className="citizen-panel">
      <h2>Generate mitigation advisory draft</h2>
      <p className="citizen-note" style={{marginTop: 6}}>
        Generates a mitigation checklist when a city in your assigned region has a PAQI Hawanama city-average reading
        {config.data
          ? ` within the last ${config.data.freshness_hours} hours at or above AQI ${config.data.min_aqi}.`
          : " meeting the service’s configured AQI eligibility threshold."}
      </p>
      {cities.length === 0 ? (
        <p className="citizen-note" style={{marginTop: 12}}>No monitored cities are assigned to your region.</p>
      ) : (
        <form onSubmitCapture={validateForm} onSubmit={e => void generate(e)} style={{marginTop: 14}}>
          <label>Monitored city
            <select value={cityId} onChange={e => { setCityId(Number(e.target.value)); setError(""); setDraft(null); }} required>
              {cities.map(({city}) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
          </label>
          {hawanama && <p className="citizen-note">
            PAQI Hawanama · AQI {hawanama.aqi} · {timestamp(hawanama.recorded_at)}
          </p>}
          {!eligible && <p className="citizen-note" role="status">{config.error || cityHistory.error ? "Advisory data could not be loaded. Refresh data to retry." :
            !config.data || cityHistory.loading ? "Checking Hawanama history…" :
            !hawanama ? "No recent PAQI Hawanama reading for this city." :
            "The latest Hawanama reading is below the advisory threshold."}</p>}
          <button disabled={busy || !eligible}>{busy ? "Generating…" : "Generate draft"}</button>
        </form>
      )}
      {error && <p className="civic-alert-error" role="alert" style={{marginTop: 12}}>{error}</p>}
    </section>

    <section className="citizen-panel" aria-label="Advisory checklist output">
      <h2>Draft checklist</h2>
      {!draft && <p className="citizen-note" style={{marginTop: 8}}>No advisory generated in this session yet.</p>}
      {draft && <>
        <p className="citizen-notice" style={{marginTop: 10}}>
          <strong>Draft for human review</strong> · Generator: Rules-based checklist (<code>{draft.generator}</code>) · Source AQI {draft.aqi} observed {timestamp(draft.observed_at)}
        </p>
        <ol style={{marginTop: 14, paddingLeft: 20, display: "grid", gap: 8}}>
          {draft.checklist.map((step, idx) => <li key={idx}>{step}</li>)}
        </ol>
        <p className="citizen-note" style={{marginTop: 12}}>
          No automated dispatch or enforcement occurs from this draft. Review local ground evidence before acting.
        </p>
      </>}
    </section>
  </div>;
}

const REQUISITION_FILTERS = ["pending", "approved", "denied", "all"] as const;

function DecisionForm({busy, onDecide}: {
  busy: boolean; onDecide: (decision: "approved" | "denied", reason: string) => Promise<void>;
}) {
  const [decision, setDecision] = useState<"approved" | "denied">("approved");
  const [reason, setReason] = useState("");
  const [confirmedFinal, setConfirmedFinal] = useState(false);
  return (
    <form onSubmitCapture={validateForm} onSubmit={e => {
      e.preventDefault();
      if (!confirmedFinal || busy || !reason.trim()) return;
      setConfirmedFinal(false);
      void onDecide(decision, reason);
    }} className="staff-divider-form">
      <h3>Record one-time decision</h3>
      <div className="civic-radio-list" role="radiogroup" aria-label="Decision">
        <label>
          <input type="radio" name="decision" checked={decision === "approved"} disabled={busy} onChange={() => { setConfirmedFinal(false); setDecision("approved"); }} />
          Approve requisition
        </label>
        <label>
          <input type="radio" name="decision" checked={decision === "denied"} disabled={busy} onChange={() => { setConfirmedFinal(false); setDecision("denied"); }} />
          Deny requisition
        </label>
      </div>
      <label>Decision reason (required)
        <textarea value={reason} disabled={busy} onChange={e => { setConfirmedFinal(false); setReason(e.target.value); }} required maxLength={4000} />
      </label>
      <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
        <input type="checkbox" disabled={busy} checked={confirmedFinal} onChange={e => setConfirmedFinal(e.target.checked)} required />
        I confirm this {decision === "approved" ? "approval" : "denial"} is final and auditable.
      </label>
      <button disabled={busy || !confirmedFinal || !reason.trim()}>
        {busy ? "Recording…" : decision === "approved" ? "Approve requisition" : "Deny requisition"}
      </button>
    </form>
  );
}

function RequisitionsSection({api, role, regions, revision}: {
  api: RequestApi; role: string; regions: Region[]; revision: number;
}) {
  const defaultStatus = role === "super_admin" ? "pending" : "all";
  const [statusFilter, setStatusFilter] = useState<string>(() => readQueryStatus(REQUISITION_FILTERS, defaultStatus));
  const [items, setItems] = useState<RequisitionRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const fetchPage = useCallback(async (signal?: AbortSignal, beforeId?: number) => {
    const params = new URLSearchParams({limit: "25"});
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (beforeId) params.set("before_id", String(beforeId));
    return api<RequisitionRecord[]>(`/requisitions?${params.toString()}`, {signal});
  }, [api, statusFilter]);

  useEffect(() => {
    syncQueryParam("status", statusFilter);
  }, [statusFilter]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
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
      setError(err instanceof Error ? err.message : "Couldn’t load more requisitions.");
    } finally {
      setBusy(false);
    }
  }

  async function submitNew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError(""); setNotice("");
    try {
      const created = await api<RequisitionRecord>("/requisitions", {
        method: "POST",
        body: JSON.stringify({
          resource_type: String(data.get("resource_type") ?? "").trim(),
          quantity: Number(data.get("quantity")),
          justification: String(data.get("justification") ?? "").trim(),
        }),
      });
      form.reset();
      setNotice(`Requisition #${created.id} submitted with Pending status.`);
      setSelectedId(null);
      setReloadToken(v => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t submit requisition.");
    } finally {
      setBusy(false);
    }
  }

  async function submitDecision(reqId: number, decision: "approved" | "denied", reason: string) {
    if (busy || loading || reqId !== selectedId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const updated = await api<RequisitionRecord>(`/requisitions/${reqId}/decision`, {
        method: "PATCH",
        body: JSON.stringify({status: decision, reason: reason.trim()}),
      });
      setNotice(`Requisition #${updated.id} ${updated.status}.`);
      setReloadToken(v => v + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("This requisition was already decided. Reloaded the saved outcome.");
        setReloadToken(v => v + 1);
      } else {
        setError(err instanceof Error ? err.message : "Couldn’t record decision.");
      }
    } finally {
      setBusy(false);
    }
  }

  const regionName = (id: number) => regions.find(r => r.id === id)?.name ?? `Region #${id}`;
  const detailHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selectedId !== null) detailHeading.current?.focus();
  }, [selectedId]);

  const selected = items.find(i => i.id === selectedId) ?? null;

  return <div style={{display: "grid", gap: 20}}>
    {error && <p className="civic-alert-error" role="alert">{error}</p>}
    {notice && <p className="civic-alert-ok" role="status">{notice}</p>}

    {role === "regional_officer" && (
      <section className="citizen-panel" aria-label="Submit resource requisition">
        <h2>Submit a resource requisition</h2>
        <p className="citizen-note" style={{marginTop: 4}}>
          Assigned region: <strong>{regions[0]?.name ?? "Loading assigned region…"}</strong> (read-only scope)
        </p>
        <form onSubmitCapture={validateForm} onSubmit={e => void submitNew(e)} style={{marginTop: 12, maxWidth: 620}}>
          <label>Resource type (required)
            <input name="resource_type" required maxLength={150} placeholder="e.g., Mobile air quality inspection unit" />
          </label>
          <label>Quantity (required, positive integer)
            <input name="quantity" type="number" min={1} max={2147483647} step={1} required />
          </label>
          <label>Operational justification (required)
            <textarea name="justification" required maxLength={4000} placeholder="Describe local incident load, observed AQI conditions, and deployment purpose." />
          </label>
          <button disabled={busy}>{busy ? "Submitting…" : "Submit requisition"}</button>
        </form>
      </section>
    )}

    <div className="civic-split-grid">
      <section className="citizen-panel" aria-label="Requisition queue" aria-busy={loading}>
        <div className="citizen-section-heading">
          <h2>{role === "super_admin" || role === "provincial_admin" ? "Requisition review queue" : "Resource requisitions"}</h2>
          <label className="citizen-range">Status
            <select value={statusFilter} disabled={busy} onChange={e => {
              setSelectedId(null);
              setItems([]);
              setHasMore(false);
              setStatusFilter(e.target.value);
            }}>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="denied">Denied</option>
              <option value="all">All statuses</option>
            </select>
          </label>
        </div>
        {loading && <p role="status">Loading requisitions…</p>}
        {!loading && items.length === 0 && <p className="citizen-note">No requisitions match this filter.</p>}
        {items.length > 0 && <div className="civic-table-wrap">
          <table className="civic-table">
            <caption>Scoped resource requisitions</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Region</th>
                <th scope="col">Resource</th>
                <th scope="col" className="num">Qty</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map(req => <tr key={req.id} className={req.id === selected?.id ? "is-selected" : undefined}>
                <td>#{req.id}</td>
                <td>{regionName(req.region_id)}</td>
                <td>{req.resource_type}</td>
                <td className="num">{req.quantity}</td>
                <td><StatusBadge status={req.status} /></td>
                <td>
                  <button type="button" className="secondary" disabled={busy || loading} onClick={() => setSelectedId(selectedId === req.id ? null : req.id)}>{selectedId === req.id ? "Close" : "View"}</button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
        {hasMore && <div style={{marginTop: 12}}>
          <button type="button" className="secondary" disabled={busy} onClick={() => void loadMore()}>Load more</button>
        </div>}
      </section>

      <section className="citizen-panel" aria-label="Requisition detail">
        <h2 ref={detailHeading} tabIndex={-1}>{selected ? `Requisition #${selected.id}` : "Select a requisition"}</h2>
        {!selected && <p className="citizen-note" style={{marginTop: 8}}>Select a requisition row to inspect justification and decision details.</p>}
        {selected && <>
          <p style={{marginTop: 8}}><StatusBadge status={selected.status} /> · <strong>{regionName(selected.region_id)}</strong></p>
          <dl style={{display: "grid", gap: 8, margin: "12px 0"}}>
            <div><dt className="citizen-note">Resource & quantity</dt><dd>{selected.resource_type} × {selected.quantity}</dd></div>
            <div><dt className="citizen-note">Submitted</dt><dd>{timestamp(selected.created_at)}</dd></div>
            {selected.reviewed_at && <div><dt className="citizen-note">Decided</dt><dd>{timestamp(selected.reviewed_at)}{selected.reviewed_by ? ` (Reviewer #${selected.reviewed_by})` : ""}</dd></div>}
          </dl>
          <p className="citizen-note">Justification</p>
          <p className="staff-note-box">
            {selected.justification}
          </p>
          {selected.admin_remark && <>
            <p className="citizen-note" style={{marginTop: 10}}>Decision remarks</p>
            <p className="staff-remark-box">
              {selected.admin_remark}
            </p>
          </>}
          {(role === "super_admin" || role === "provincial_admin") && !loading && selected.status === "pending" && (
            <DecisionForm key={selected.id} busy={busy}
              onDecide={(decision, reason) => submitDecision(selected.id, decision, reason)} />
          )}
        </>}
      </section>
    </div>
  </div>;
}

function IncidentSummaryTable({api, cities, regions, scopeLabel, revision}: {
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

function SuperAdminAccounts({api, regions, provinces, revision}: {
  api: RequestApi; regions: Region[]; provinces: Province[]; revision: number;
}) {
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<Profile | null>(null);
  const [targetRole, setTargetRole] = useState<"citizen" | "regional_officer" | "provincial_admin">("citizen");
  const [targetRegion, setTargetRegion] = useState<string>("");
  const [targetProvince, setTargetProvince] = useState<string>("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [appFilter, setAppFilter] = useState<"all" | "pending" | "approved" | "denied">("pending");
  const [apps, setApps] = useState<RoleApplicationRecord[]>([]);
  const [appsLoading, setAppsLoading] = useState(true);
  const [selectedApp, setSelectedApp] = useState<RoleApplicationRecord | null>(null);
  const [appDecision, setAppDecision] = useState<"approved" | "denied">("approved");
  const [appRemark, setAppRemark] = useState("");
  const [appConfirmed, setAppConfirmed] = useState(false);
  const [appBusy, setAppBusy] = useState(false);
  const [appError, setAppError] = useState("");
  const [appNotice, setAppNotice] = useState("");
  const [appRev, setAppRev] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setAppsLoading(true); setAppError("");
    const qs = appFilter === "all" ? "" : `?status=${appFilter}`;
    api<RoleApplicationRecord[]>(`/role-applications${qs}`, {signal: controller.signal})
      .then(rows => { if (!controller.signal.aborted) setApps(rows); })
      .catch((err: Error) => { if (!controller.signal.aborted) setAppError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setAppsLoading(false); });
    return () => controller.abort();
  }, [api, appFilter, appRev, revision]);

  async function decideApplication(event: FormEvent) {
    event.preventDefault();
    if (!selectedApp || appBusy || !appConfirmed) return;
    setAppBusy(true); setAppError(""); setAppNotice("");
    try {
      const updated = await api<RoleApplicationRecord>(`/role-applications/${selectedApp.id}/decision`, {
        method: "PATCH",
        body: JSON.stringify({status: appDecision, reason: appRemark.trim()}),
      });
      setSelectedApp(null);
      setAppRemark("");
      setAppConfirmed(false);
      setAppNotice(`Application #${updated.id} ${updated.status} for ${updated.user_email}.`);
      setAppRev(v => v + 1);
      if (updated.status === "approved") {
        setUsers(prev => prev.map(u => u.id === updated.user_id ? {
          ...u,
          role: updated.requested_role,
          province_id: updated.province_id,
          region_id: updated.region_id,
        } : u));
      }
    } catch (err) {
      setAppError(err instanceof Error ? err.message : "Couldn’t save application decision.");
    } finally {
      setAppBusy(false);
    }
  }

  const appScopeText = (a: RoleApplicationRecord) => {
    if (a.requested_role === "regional_officer") return regions.find(r => r.id === a.region_id)?.name ?? `Region #${a.region_id}`;
    return provinces.find(p => p.id === a.province_id)?.name ?? `Province #${a.province_id}`;
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    api<Profile[]>(`/admin/users?limit=50&offset=${offset}`, {signal: controller.signal}).then(rows => {
      if (controller.signal.aborted) return;
      setUsers(rows);
    }).catch((err: Error) => {
      if (!controller.signal.aborted) setError(err.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, offset, revision]);

  function selectAccount(user: Profile) {
    setSelectedUser(user);
    const nextRole = user.role === "regional_officer" || user.role === "provincial_admin" ? user.role : "citizen";
    setTargetRole(nextRole);
    setTargetRegion(user.region_id ? String(user.region_id) : "");
    setTargetProvince(user.province_id ? String(user.province_id) : "");
    setConfirmed(false);
    setError("");
    setNotice("");
  }

  async function saveRole(event: FormEvent) {
    event.preventDefault();
    if (!selectedUser || busy || !confirmed) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const updated = await api<Profile>(`/admin/users/${selectedUser.id}/role`, {
        method: "PATCH",
        body: JSON.stringify({
          role: targetRole,
          region_id: targetRole === "regional_officer" ? Number(targetRegion) : null,
          province_id: targetRole === "provincial_admin" ? Number(targetProvince) : null,
        }),
      });
      setUsers(prev => prev.map(u => u.id === updated.id ? updated : u));
      setSelectedUser(updated);
      setConfirmed(false);
      setNotice(`Updated ${updated.email} to ${ROLE_LABELS[updated.role] ?? updated.role}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t update account role.");
    } finally {
      setBusy(false);
    }
  }

  const scopeText = (u: Profile) => {
    if (u.role === "super_admin") return "National (Operator protected)";
    if (u.role === "regional_officer") return regions.find(r => r.id === u.region_id)?.name ?? `Region #${u.region_id}`;
    if (u.role === "provincial_admin") return provinces.find(p => p.id === u.province_id)?.name ?? `Province #${u.province_id}`;
    return "Public citizen scope";
  };

  const derivedProvinceName = targetRole === "regional_officer" && targetRegion
    ? provinces.find(p => p.id === regions.find(r => r.id === Number(targetRegion))?.province_id)?.name
    : undefined;

  return <div className="civic-split-grid">
    <section className="citizen-panel" aria-label="Accounts directory" aria-busy={loading}>
      <div className="citizen-section-heading">
        <h2>Registered accounts</h2>
        <div className="civic-inline-actions">
          <button type="button" className="secondary" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</button>
          <button type="button" className="secondary" disabled={users.length < 50 || loading} onClick={() => setOffset(offset + 50)}>Next</button>
        </div>
      </div>
      {error && <p className="civic-alert-error" role="alert">{error}</p>}
      {notice && <p className="civic-alert-ok" role="status">{notice}</p>}
      {loading && <p role="status">Loading accounts…</p>}
      {users.length > 0 && <div className="civic-table-wrap">
        <table className="civic-table">
          <caption>Accounts (showing offset {offset + 1}–{offset + users.length})</caption>
          <thead>
            <tr>
              <th scope="col">Name & email</th>
              <th scope="col">Role</th>
              <th scope="col">Scope</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {users.map(u => <tr key={u.id} className={selectedUser?.id === u.id ? "is-selected" : undefined}>
              <td><strong>{u.name}</strong><br /><span className="citizen-note">{u.email}</span></td>
              <td>{ROLE_LABELS[u.role] ?? u.role}</td>
              <td>{scopeText(u)}</td>
              <td>
                {u.role === "super_admin"
                  ? <span className="citizen-note">Read-only</span>
                  : <button type="button" className="secondary" onClick={() => selectAccount(u)}>Assign role</button>}
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    </section>

    <section className="citizen-panel" aria-label="Role and scope editor">
      <h2>{selectedUser ? `Edit role · ${selectedUser.name}` : "Role and scope assignment"}</h2>
      {!selectedUser && <p className="citizen-note" style={{marginTop: 8}}>Select a non-Super-Admin account from the table to modify its role and geographic scope.</p>}
      {selectedUser && <form onSubmitCapture={validateForm} onSubmit={e => void saveRole(e)} style={{marginTop: 12}}>
        <p className="citizen-note">Account: <strong>{selectedUser.email}</strong> · Current role: <strong>{ROLE_LABELS[selectedUser.role] ?? selectedUser.role}</strong></p>
        <label>Target role
          <select value={targetRole} onChange={e => {
            setTargetRole(e.target.value as "citizen" | "regional_officer" | "provincial_admin");
            setConfirmed(false);
          }}>
            <option value="citizen">Citizen (clears administrative scope)</option>
            <option value="regional_officer">Regional Officer (requires assigned region)</option>
            <option value="provincial_admin">Provincial Admin (requires assigned province)</option>
          </select>
        </label>
        {targetRole === "regional_officer" && <>
          <label>Assigned region (required)
            <select value={targetRegion} onChange={e => { setTargetRegion(e.target.value); setConfirmed(false); }} required>
              <option value="" disabled>Select a region</option>
              {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
            </select>
          </label>
          {derivedProvinceName && <p className="citizen-note">Derived province: <strong>{derivedProvinceName}</strong></p>}
        </>}
        {targetRole === "provincial_admin" && (
          <label>Assigned province (required)
            <select value={targetProvince} onChange={e => { setTargetProvince(e.target.value); setConfirmed(false); }} required>
              <option value="" disabled>Select a province</option>
              {provinces.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />
          Confirm updating {selectedUser.email} to {ROLE_LABELS[targetRole]}.
        </label>
        <div className="civic-inline-actions">
          <button disabled={busy || !confirmed}>{busy ? "Saving…" : "Save role assignment"}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setSelectedUser(null)}>Cancel</button>
        </div>
      </form>}
    </section>

    <section className="citizen-panel" aria-label="Role applications" aria-busy={appsLoading} style={{gridColumn: "1 / -1"}}>
      <div className="citizen-section-heading">
        <div>
          <h2>Role applications</h2>
          <p className="citizen-note">Review citizen requests for Regional Officer or Provincial Admin access.</p>
        </div>
        <label className="citizen-range">Status
          <select value={appFilter} onChange={e => { setAppFilter(e.target.value as "all" | "pending" | "approved" | "denied"); setSelectedApp(null); }}>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="denied">Denied</option>
            <option value="all">All statuses</option>
          </select>
        </label>
      </div>
      {appError && <p className="civic-alert-error" role="alert">{appError}</p>}
      {appNotice && <p className="civic-alert-ok" role="status">{appNotice}</p>}
      {appsLoading && <p role="status">Loading role applications…</p>}
      {!appsLoading && apps.length === 0 && <p className="citizen-note">No role applications match this filter.</p>}
      {apps.length > 0 && <div className="civic-table-wrap">
        <table className="civic-table">
          <caption>Citizen staff-role applications</caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Applicant</th>
              <th scope="col">Requested role</th>
              <th scope="col">Scope</th>
              <th scope="col">Status</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {apps.map(a => <tr key={a.id} className={selectedApp?.id === a.id ? "is-selected" : undefined}>
              <td>#{a.id}</td>
              <td><strong>{a.user_name}</strong><br /><span className="citizen-note">{a.user_email}</span></td>
              <td>{ROLE_LABELS[a.requested_role] ?? a.requested_role}</td>
              <td>{appScopeText(a)}</td>
              <td><StatusBadge status={a.status} /></td>
              <td>
                <button type="button" className="secondary" onClick={() => {
                  setSelectedApp(a);
                  setAppDecision("approved");
                  setAppRemark("");
                  setAppConfirmed(false);
                }}>{a.status === "pending" ? "Review" : "View"}</button>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      {selectedApp && <div className="staff-note-box" style={{marginTop: 14}}>
        <h3>Application #{selectedApp.id} · {selectedApp.user_name}</h3>
        <p className="citizen-note">{selectedApp.user_email} · {ROLE_LABELS[selectedApp.requested_role] ?? selectedApp.requested_role} · {appScopeText(selectedApp)} · Submitted {timestamp(selectedApp.created_at)}</p>
        <p style={{whiteSpace: "pre-wrap", marginTop: 8}}>{selectedApp.reason}</p>
        {selectedApp.status === "pending" ? (
          <form onSubmitCapture={validateForm} onSubmit={e => void decideApplication(e)} style={{marginTop: 12}}>
            <label>Decision
              <select value={appDecision} onChange={e => { setAppDecision(e.target.value as "approved" | "denied"); setAppConfirmed(false); }}>
                <option value="approved">Approve and assign role</option>
                <option value="denied">Deny application</option>
              </select>
            </label>
            <label>Reviewer note (required)
              <textarea value={appRemark} onChange={e => setAppRemark(e.target.value)} rows={2} maxLength={4000} required
                placeholder="State the reason for approval or denial." />
            </label>
            <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
              <input type="checkbox" checked={appConfirmed} onChange={e => setAppConfirmed(e.target.checked)} required />
              Confirm {appDecision === "approved" ? `approving ${selectedApp.user_email} as ${ROLE_LABELS[selectedApp.requested_role]}` : `denying ${selectedApp.user_email}'s application`}.
            </label>
            <div className="civic-inline-actions">
              <button disabled={appBusy || !appConfirmed}>{appBusy ? "Saving…" : "Submit decision"}</button>
              <button type="button" className="secondary" disabled={appBusy} onClick={() => setSelectedApp(null)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div style={{marginTop: 8}}>
            {selectedApp.admin_remark && <p><strong>Reviewer note:</strong> {selectedApp.admin_remark}</p>}
            <button type="button" className="secondary" style={{marginTop: 8}} onClick={() => setSelectedApp(null)}>Close</button>
          </div>
        )}
      </div>}
    </section>
  </div>;
}

function SuperAdminFeedback({api, regions, revision}: {
  api: RequestApi; regions: Region[]; revision: number;
}) {
  const feedback = useResource<FeedbackSummary[]>(api, "/feedback/summary", revision);
  return <section className="citizen-panel" aria-label="Regional feedback aggregates" aria-busy={feedback.loading}>
    <h2>Regional response feedback summary</h2>
    <p className="citizen-note" style={{marginTop: 4}}>
      All-time privacy-preserving regional averages (1 to 5 scale). Individual citizen comments and identities are not exposed here.
    </p>
    {feedback.loading && <p role="status">Loading feedback aggregates…</p>}
    {feedback.error && <p className="civic-alert-error" role="alert">Couldn’t load feedback aggregates.</p>}
    {feedback.data && feedback.data.length === 0 && (
      <p className="citizen-note" style={{marginTop: 12}}>No citizen ratings have been submitted yet.</p>
    )}
    {feedback.data && feedback.data.length > 0 && (
      <div className="civic-table-wrap" style={{marginTop: 12}}>
        <table className="civic-table">
          <caption>All-time citizen ratings by region</caption>
          <thead>
            <tr>
              <th scope="col">Region</th>
              <th scope="col" className="num">Average rating (out of 5)</th>
              <th scope="col" className="num">Ratings count</th>
            </tr>
          </thead>
          <tbody>
            {feedback.data.map(row => <tr key={row.region_id}>
              <td><strong>{regions.find(r => r.id === row.region_id)?.name ?? `Region #${row.region_id}`}</strong></td>
              <td className="num"><strong>{row.average_rating.toFixed(2)}</strong> / 5</td>
              <td className="num">{row.count}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    )}
  </section>;
}

function OverviewMonitoring({api, cities, regions, provinces, profile, revision, navigate}: {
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

function StaffMapSection({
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

export function StaffPortal({token, profile, onSignOut, renderProfile}: {
  token: string;
  profile: Profile;
  onSignOut: () => void;
  renderProfile: (regions: Region[], provinces: Province[]) => ReactNode;
}) {
  const navItems = NAV_BY_ROLE[profile.role] ?? NAV_BY_ROLE.regional_officer;
  const landing = defaultLandingForRole(profile.role);
  const landingPathname = landing.split("?")[0];
  const directoryCity = Number(new URLSearchParams(window.location.search).get("city")) || undefined;
  const [mapCity, setMapCity] = useState<number | undefined>(directoryCity);
  const overview = profile.role === "regional_officer" ? "/region" : profile.role === "provincial_admin" ? "/province" : "/admin";
  const [pathname, setPathname] = useState(() =>
    window.location.pathname === "/" ? landingPathname : window.location.pathname
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [revision, setRevision] = useMonitoringRefresh([overview, "/catalogue", "/compare", "/map"].includes(pathname));
  const headingRef = useRef<HTMLHeadingElement>(null);

  const api: RequestApi = useCallback(async <T,>(path: string, init?: RequestInit) => {
    try {
      return await request<T>(path, token, init);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !init?.signal?.aborted) onSignOut();
      throw err;
    }
  }, [token, onSignOut]);

  const catalogue = useResource<Snapshot[]>(api, "/cities", revision);
  const regions = useResource<Region[]>(api, "/regions", revision);
  const provinces = useResource<Province[]>(api, "/provinces", revision);

  useEffect(() => {
    if (
      window.location.pathname === "/" ||
      window.location.pathname === "/sign-in" ||
      window.location.pathname === "/create-account"
    ) {
      window.history.replaceState(null, "", landing);
      setPathname(landingPathname);
    }
    const onPop = () => { setPathname(window.location.pathname); setMenuOpen(false); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [landing, landingPathname]);

  const allowed = isRouteAllowedForRole(profile.role, pathname);
  const currentTitle = !allowed
    ? "Access denied"
    : navItems.find(([path]) => path === pathname)?.[1] ?? ROLE_LABELS[profile.role] ?? "Portal";

  useEffect(() => { document.title = `${currentTitle} · AQMS`; }, [currentTitle]);

  function navigate(target: string) {
    const targetPathname = target.split("?")[0];
    if (target === window.location.pathname + window.location.search) return;
    window.history.pushState(null, "", target);
    setPathname(targetPathname);
    setMenuOpen(false);
    window.scrollTo(0, 0);
    headingRef.current?.focus({preventScroll: true});
  }

  const scopeBadge = useMemo(() => {
    const roleText = ROLE_LABELS[profile.role] ?? profile.role;
    if (profile.role === "regional_officer" && regions.data?.[0]) return `${roleText} · ${regions.data[0].name}`;
    if (profile.role === "provincial_admin" && provinces.data?.[0]) return `${roleText} · ${provinces.data[0].name}`;
    if (profile.role === "super_admin") return `${roleText} · National`;
    return roleText;
  }, [profile.role, regions.data, provinces.data]);

  const isMonitoringPath = (path: string) => ["/region", "/province", "/admin", "/catalogue", "/map", "/compare"].includes(path);
  const renderNavigation = (items: typeof navItems) => items.map(([path, label]) => {
      const targetHref = path === landingPathname ? landing : path;
      return (
        <li key={path}>
          <a href={targetHref} aria-current={pathname === path ? "page" : undefined}
            onClick={e => navClick(e, () => navigate(targetHref))}>
            {label}
          </a>
        </li>
      );
    });

  const cities = catalogue.data ?? [];
  const regionList = regions.data ?? [];
  const provinceList = provinces.data ?? [];

  return <div className="citizen-shell">
    <a className="citizen-skip" href="#staff-main">Skip to content</a>
    <PortalHeader homeHref={landing} onHome={event => navClick(event, () => navigate(landing))}
      accountName={profile.name} onSignOut={onSignOut} navigationLabel="Portal navigation"
      menuOpen={menuOpen} onMenuChange={setMenuOpen} scope={scopeBadge}
      primaryNav={renderNavigation(navItems.filter(([path]) => isMonitoringPath(path)))}
      secondaryNav={renderNavigation(navItems.filter(([path]) => !isMonitoringPath(path)))} />
    <div className="citizen-layout">
      <main className="citizen-main" id="staff-main" tabIndex={-1}>
        <div className="citizen-page-heading">
          <h1 ref={headingRef} tabIndex={-1}>{currentTitle}</h1>
          <button type="button" className="secondary" disabled={catalogue.refreshing} onClick={() => setRevision(v => v + 1)}>
            Refresh data
          </button>
        </div>

        {catalogue.stale && catalogue.updated && <p role="status" className="citizen-notice">
          Refresh failed. Showing the last successful city update from {timestamp(new Date(catalogue.updated).toISOString())}.
        </p>}
        {!allowed && (
          <section className="citizen-panel" role="alert">
            <h2>403 — This role cannot access {pathname}</h2>
            <p className="citizen-note" style={{marginTop: 8}}>
              Your account is signed in as <strong>{ROLE_LABELS[profile.role] ?? profile.role}</strong>. Use an authorized route for your scope.
            </p>
            <div style={{marginTop: 14}}>
              <button onClick={() => navigate(landing)}>Return to {navItems[0][1]}</button>
            </div>
          </section>
        )}

        {allowed && catalogue.error && (
          <p className="civic-alert-error" role="alert">
            Couldn’t load scoped monitoring data.{" "}
            <button className="secondary" onClick={() => setRevision(v => v + 1)}>Try again</button>
          </p>
        )}
        {allowed && catalogue.loading && <p role="status">Loading portal data…</p>}

        {allowed && !catalogue.loading && (
          <>
            {(pathname === "/region" || pathname === "/province" || pathname === "/admin") && (
              <OverviewMonitoring api={api} cities={cities} regions={regionList} provinces={provinceList}
                profile={profile} revision={revision} navigate={navigate} />
            )}
            {pathname === "/catalogue" && catalogue.data && <CityDirectory
              api={api} cities={cities} regions={regionList} provinces={provinceList} detailPath={overview} revision={revision} />}
            {pathname === "/map" && (
              <StaffMapSection
                cities={cities}
                regions={regionList}
                provinces={provinceList}
                scopeBadge={scopeBadge}
                overviewPath={overview}
                selectedCityId={mapCity}
                onSelectCity={setMapCity}
                api={api}
                revision={revision}
                navigate={navigate}
              />
            )}
            {pathname === "/compare" && (
              <Suspense fallback={<p role="status">Loading comparison…</p>}>
                <CityComparison api={api} cityOptions={cities.map(c => c.city)} regions={regionList} initialCityId={directoryCity} />
              </Suspense>
            )}
            {pathname === "/region/incidents" && <RegionalIncidentInbox api={api} cities={cities} revision={revision} />}
            {pathname === "/region/advisories" && <RegionalAdvisories api={api} cities={cities} revision={revision} />}
            {(pathname === "/region/requisitions" || pathname === "/province/requisitions" || pathname === "/admin/requisitions") && (
              <RequisitionsSection api={api} role={profile.role} regions={regionList} revision={revision} />
            )}
            {(pathname === "/province/incidents" || pathname === "/admin/incidents") && (
              <IncidentSummaryTable cities={cities} api={api} regions={regionList} scopeLabel={scopeBadge} revision={revision} />
            )}
            {pathname === "/admin/operations" && <Suspense fallback={<p role="status">Opening operations…</p>}>
              <Operations api={api} revision={revision} />
            </Suspense>}
            {pathname === "/admin/accounts" && (
              <SuperAdminAccounts api={api} regions={regionList} provinces={provinceList} revision={revision} />
            )}
            {pathname === "/admin/feedback" && <SuperAdminFeedback api={api} regions={regionList} revision={revision} />}
            {pathname === "/profile" && renderProfile(regionList, provinceList)}
          </>
        )}
      </main>
    </div>
  </div>;
}

function PipelineStatus({cityId, api, revision}: {cityId: number; api: RequestApi; revision: number}) {
  type Series = {source: string; hours: number; last_fetch: string | null; last_input: string | null;
    published: string | null; expires: string | null; state: string};
  const status = useResource<{required_hours: number; series: Series[]}>(api, `/cities/${cityId}/pipeline`, revision);
  if (!status.data) return <p role="status">{status.error ? "Pipeline status unavailable." : "Checking forecast sources…"}</p>;
  const active = status.data.series.find(s => s.state === "current" || s.state === "expiring");
  return <section className="citizen-panel">
    <h2>Forecast status</h2>
    <p role="status">{active
      ? (active.state === "expiring" ? "One hour or less left. Check the worker. " : "") +
        sourceLabel(active.source) + " forecast expires " + timestamp(active.expires!)
      : "No current forecast. Check the worker and recent history."}</p>
    <details><summary>Source history and publication times</summary>
      {status.data.series.map(s => <div key={s.source} className="pipeline-row">
        <strong>{sourceLabel(s.source)} · {s.hours} consecutive hours ({status.data!.required_hours} needed)</strong>
        <p>Last fetch {s.last_fetch ? timestamp(s.last_fetch) : "unavailable"} · Latest input {s.last_input ? timestamp(s.last_input) : "unavailable"}</p>
        <p>{s.published ? "Published " + timestamp(s.published) + " · " + s.state : "No publication yet"}</p>
      </div>)}
    </details>
  </section>;
}
