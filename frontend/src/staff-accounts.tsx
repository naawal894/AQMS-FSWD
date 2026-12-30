import { ROLE_LABELS } from "./portal-routes";
import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { Profile, Province, Region, RequestApi } from "./api";
import { RoleApplicationReview } from "./role-application-review";

export function SuperAdminAccounts({api, regions, provinces, revision}: {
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

    <RoleApplicationReview api={api} regions={regions} provinces={provinces} revision={revision}
      onApproved={updated => setUsers(prev => prev.map(u => u.id === updated.user_id ? {
        ...u,
        role: updated.requested_role,
        province_id: updated.province_id,
        region_id: updated.region_id,
      } : u))} />
  </div>;
}
