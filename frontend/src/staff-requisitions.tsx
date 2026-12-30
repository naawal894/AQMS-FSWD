import { StatusBadge } from "./portal-routes";
import { validateForm } from "./input-validation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, timestamp } from "./api";
import type { Region, RequestApi } from "./api";
import { readQueryStatus, syncQueryParam } from "./staff-navigation";
import type { RequisitionRecord } from "./staff-records";
import { DecisionForm } from "./requisition-decision";

const REQUISITION_FILTERS = ["pending", "approved", "denied", "all"] as const;

export function RequisitionsSection({api, role, regions, revision}: {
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
