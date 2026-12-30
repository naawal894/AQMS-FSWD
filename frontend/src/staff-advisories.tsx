import { validateForm } from "./input-validation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { timestamp } from "./api";
import type { Observation, RequestApi, Snapshot } from "./api";
import { useResource } from "./citizen-data";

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

export function RegionalAdvisories({api, cities, revision}: {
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
