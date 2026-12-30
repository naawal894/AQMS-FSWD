import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { request, timestamp } from "./api";
import type { Profile, Province, Region } from "./api";
import { ROLE_LABELS, StatusBadge } from "./portal-routes";

export function ProfileRoleApplications({token, profile, regions, provinces}: {
  token: string; profile: Profile; regions: Region[]; provinces: Province[];
}) {
  const [applications, setApplications] = useState<import("./api").RoleApplicationRecord[]>([]);
  const [appRole, setAppRole] = useState<"regional_officer" | "provincial_admin">("regional_officer");
  const [appRegion, setAppRegion] = useState("");
  const [appProvince, setAppProvince] = useState("");
  const [appReason, setAppReason] = useState("");
  const [appBusy, setAppBusy] = useState(false);
  const [appError, setAppError] = useState("");
  const [appNote, setAppNote] = useState("");
  const [appVersion, setAppVersion] = useState(0);

  useEffect(() => {
    if (profile.role !== "citizen") return;
    const controller = new AbortController();
    request<import("./api").RoleApplicationRecord[]>("/role-applications", token, {signal: controller.signal})
      .then(rows => { if (!controller.signal.aborted) setApplications(rows); })
      .catch(() => { if (!controller.signal.aborted) setApplications([]); });
    return () => controller.abort();
  }, [profile.role, token, appVersion]);

  async function submitRoleApplication(event: FormEvent) {
    event.preventDefault();
    setAppBusy(true); setAppError(""); setAppNote("");
    try {
      await request<import("./api").RoleApplicationRecord>("/role-applications", token, {
        method: "POST",
        body: JSON.stringify({
          requested_role: appRole,
          region_id: appRole === "regional_officer" ? Number(appRegion) : null,
          province_id: appRole === "provincial_admin" ? Number(appProvince) : null,
          reason: appReason.trim(),
        }),
      });
      setAppReason("");
      setAppNote("Role application submitted. A Super Admin will review your request.");
      setAppVersion(v => v + 1);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : "Couldn’t submit role application.");
    } finally {
      setAppBusy(false);
    }
  }

  const hasPendingApp = applications.some(a => a.status === "pending");
  const scopeForApp = (a: import("./api").RoleApplicationRecord) => {
    if (a.requested_role === "regional_officer") {
      return regions.find(r => r.id === a.region_id)?.name ?? `Region #${a.region_id}`;
    }
    return provinces.find(p => p.id === a.province_id)?.name ?? `Province #${a.province_id}`;
  };
  return profile.role === "citizen" ? (
    <section className="citizen-panel" aria-label="Apply for a staff role" style={{gridColumn: "1 / -1"}}>
      <h2>Apply for a staff role</h2>
      <p className="citizen-note" style={{marginTop: 6}}>
        Request access as a Regional Officer or Provincial Admin. Super Admin accounts are managed by the deployment operator only.
      </p>
      {appError && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{appError}</p>}
      {appNote && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{appNote}</p>}
      <form onSubmitCapture={validateForm} onSubmit={e => void submitRoleApplication(e)} style={{marginTop: 12}}>
        <label>Requested role (required)
          <select value={appRole} onChange={e => setAppRole(e.target.value as "regional_officer" | "provincial_admin")} disabled={hasPendingApp || appBusy}>
            <option value="regional_officer">Regional Officer (assigned region)</option>
            <option value="provincial_admin">Provincial Admin (assigned province)</option>
          </select>
        </label>
        {appRole === "regional_officer" ? (
          <label>Region (required)
            <select value={appRegion} onChange={e => setAppRegion(e.target.value)} required disabled={hasPendingApp || appBusy}>
              <option value="" disabled>Select a region</option>
              {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
            </select>
          </label>
        ) : (
          <label>Province (required)
            <select value={appProvince} onChange={e => setAppProvince(e.target.value)} required disabled={hasPendingApp || appBusy}>
              <option value="" disabled>Select a province</option>
              {provinces.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label>Reason / justification (required)
          <textarea value={appReason} onChange={e => setAppReason(e.target.value)} rows={3} maxLength={4000} required disabled={hasPendingApp || appBusy}
            placeholder="Briefly describe your role or responsibility for this region or province." />
        </label>
        <button disabled={hasPendingApp || appBusy}>
          {hasPendingApp ? "Application pending review" : appBusy ? "Submitting…" : "Submit role application"}
        </button>
      </form>
      {applications.length > 0 && (
        <div className="civic-table-wrap" style={{marginTop: 16}}>
          <table className="civic-table">
            <caption>Your role applications</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Requested role</th>
                <th scope="col">Scope</th>
                <th scope="col">Submitted</th>
                <th scope="col">Status</th>
                <th scope="col">Reviewer note</th>
              </tr>
            </thead>
            <tbody>
              {applications.map(a => <tr key={a.id}>
                <td>#{a.id}</td>
                <td>{ROLE_LABELS[a.requested_role] ?? a.requested_role}</td>
                <td>{scopeForApp(a)}</td>
                <td>{timestamp(a.created_at)}</td>
                <td><StatusBadge status={a.status} /></td>
                <td>{a.admin_remark ?? "—"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  ) : null;
}
