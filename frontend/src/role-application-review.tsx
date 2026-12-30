import { ROLE_LABELS, StatusBadge } from "./portal-routes";
import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { timestamp } from "./api";
import type { Province, Region, RequestApi, RoleApplicationRecord } from "./api";

export function RoleApplicationReview({api, regions, provinces, revision, onApproved}: {
  api: RequestApi; regions: Region[]; provinces: Province[]; revision: number;
  onApproved: (application: RoleApplicationRecord) => void;
}) {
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
      if (updated.status === "approved") onApproved(updated);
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
  return <section className="citizen-panel" aria-label="Role applications" aria-busy={appsLoading} style={{gridColumn: "1 / -1"}}>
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
  </section>;
}
