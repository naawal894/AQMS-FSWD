import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import { request, timestamp } from "./api";
import type { Profile, Snapshot } from "./api";
import type { CitizenNavigate } from "./citizen";
import { navClick } from "./portal-links";

type AlertRule = { id: number; city_id: number; threshold_aqi: number; is_active: boolean };
type AlertAttempt = { id: number; rule_id: number; aqi_value: number; status: string; attempted_at: string | null };

const ALERT_STATUS_LABELS: Record<string, string> = {
  sending: "Sending",
  sent: "Accepted by mail relay",
  failed: "Couldn’t send",
  unknown: "Delivery unknown",
  unconfigured: "Email unavailable",
};

export function CitizenAlertsPage({token, cities, profile, navigate, selectedCity}: {
  token: string;
  cities: Snapshot[];
  profile: Profile;
  navigate: CitizenNavigate;
  selectedCity?: number;
}) {
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [attempts, setAttempts] = useState<AlertAttempt[]>([]);
  const [edit, setEdit] = useState<AlertRule | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AlertRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const verified = Boolean(profile.email_verified_at);

  useEffect(() => {
    const controller = new AbortController();
    const init = {signal: controller.signal};
    Promise.all([
      request<AlertRule[]>("/alerts/rules", token, init),
      request<AlertAttempt[]>("/alerts/history", token, init),
    ]).then(([rulesFound, attemptsFound]) => {
      if (!controller.signal.aborted) { setRules(rulesFound); setAttempts(attemptsFound); }
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [token, revision]);

  async function perform(action: () => Promise<unknown>, message: string) {
    setBusy(true); setStatus(""); setError("");
    try { await action(); setStatus(message); setRevision(value => value + 1); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Request failed"); }
    finally { setBusy(false); }
  }

  const cityName = (id: number) => cities.find(c => c.city.id === id)?.city.name ?? `City #${id}`;

  return <div style={{display: "grid", gap: 20}}>
    <section className="citizen-panel">
      <p className="citizen-note" style={{margin: 0}}>
        Notifications require a verified email address and a PAQI Hawanama city-average reading from the last three hours above your saved AQI threshold (0-500).
      </p>
      {!verified && (
        <p className="citizen-notice" style={{marginTop: 10}}>
          <strong>Email not yet verified ({profile.email}).</strong> Saved rules activate after verification.{" "}
          <a href="/profile" onClick={e => navClick(e, () => navigate("/profile"))}>Verify email in Profile</a>
        </p>
      )}
      {error && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{error}</p>}
      {status && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{status}</p>}
    </section>

    <div className="civic-split-grid">
      <section className="citizen-panel" aria-label="Alert rule editor">
        <h2>{edit ? `Edit alert rule #${edit.id}` : "Create an alert rule"}</h2>
        <form onSubmitCapture={validateForm} key={edit?.id ?? `new-${selectedCity ?? ""}`} onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          void perform(async () => {
            await request(edit ? `/alerts/rules/${edit.id}` : "/alerts/rules", token, {
              method: edit ? "PATCH" : "POST",
              body: JSON.stringify({
                city_id: Number(fields.get("city")),
                threshold_aqi: Number(fields.get("threshold")),
                is_active: fields.has("active"),
              }),
            });
            setEdit(null);
            form.reset();
          }, edit ? "Alert rule updated." : "Alert rule created.");
        }} style={{marginTop: 12}}>
          <label>Monitored city (required)
            <select name="city" required defaultValue={edit?.city_id ?? selectedCity ?? ""}>
              <option value="" disabled>Select a city</option>
              {cities.map(({city}) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
          </label>
          <label>AQI threshold (0–500, required)
            <input name="threshold" type="number" min={0} max={500} step="any" defaultValue={edit?.threshold_aqi} required />
          </label>
          <label style={{display: "flex", alignItems: "center", gap: 8, minHeight: 40}}>
            <input name="active" type="checkbox" defaultChecked={edit?.is_active ?? true} />
            Rule enabled
          </label>
          {verified && <p className="citizen-note">Alert destination: <strong>{profile.email}</strong> (verified)</p>}
          <div className="civic-inline-actions">
            <button disabled={busy}>{edit ? "Save changes" : "Save rule"}</button>
            {edit && <button type="button" className="secondary" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>}
          </div>
        </form>
      </section>

      <section className="citizen-panel" aria-label="Saved alert rules">
        <h2>Saved alert rules</h2>
        {rules.length === 0 && <p className="citizen-note" style={{marginTop: 8}}>No threshold alert rules saved yet.</p>}
        {rules.length > 0 && <div className="civic-table-wrap" style={{marginTop: 10}}>
          <table className="civic-table">
            <caption>Your AQI alert thresholds</caption>
            <thead>
              <tr>
                <th scope="col">City</th>
                <th scope="col" className="num">Threshold</th>
                <th scope="col">State</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rules.map(rule => <tr key={rule.id}>
                <td><strong>{cityName(rule.city_id)}</strong></td>
                <td className="num">AQI &gt; {rule.threshold_aqi}</td>
                <td>{rule.is_active ? "On" : "Off"}</td>
                <td>
                  <div className="civic-inline-actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => { setEdit(rule); setConfirmDelete(null); }}>Edit</button>
                    <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(rule)}>Delete</button>
                  </div>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
        {confirmDelete && (
          <div className="civic-confirm-box" role="region" aria-label="Confirm rule deletion">
            <p>Delete alert rule for <strong>{cityName(confirmDelete.city_id)}</strong> (AQI &gt; {confirmDelete.threshold_aqi})?</p>
            <div className="civic-inline-actions" style={{marginTop: 8}}>
              <button disabled={busy} onClick={() => void perform(async () => {
                await request(`/alerts/rules/${confirmDelete.id}`, token, {method: "DELETE"});
                if (edit?.id === confirmDelete.id) setEdit(null);
                setConfirmDelete(null);
              }, "Alert rule deleted.")}>Confirm delete</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>
    </div>

    <section className="citizen-panel" aria-label="Alert delivery history">
      <h2>Delivery attempt history</h2>
      {attempts.length === 0 && <p className="citizen-note" style={{marginTop: 8}}>No alert delivery attempts recorded yet.</p>}
      {attempts.length > 0 && <div className="civic-table-wrap" style={{marginTop: 10}}>
        <table className="civic-table">
          <caption>Recorded threshold evaluation & SMTP relay statuses</caption>
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col" className="num">Triggered AQI</th>
              <th scope="col">Attempted (PKT)</th>
              <th scope="col">Relay outcome</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map(item => <tr key={item.id}>
              <td>Rule #{item.rule_id}</td>
              <td className="num"><strong>{item.aqi_value}</strong></td>
              <td>{item.attempted_at ? timestamp(item.attempted_at) : "Time unavailable"}</td>
              <td>{ALERT_STATUS_LABELS[item.status] ?? "Status unavailable"}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    </section>
  </div>;
}
