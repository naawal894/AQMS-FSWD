import { validateForm } from "./input-validation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request, timestamp } from "./api";
import type { Snapshot } from "./api";
import type { CitizenNavigate } from "./citizen";
import { StatusBadge } from "./portal-routes";
import type { IncidentRecord } from "./staff";

const CoordinatePickerMap = lazy(() =>
  import("./citizen-map").then(module => ({default: module.CoordinatePickerMap}))
);

export function CitizenReportsPage({token, cities, selectedCity, statusPage, navigate, onSignOut}: {
  statusPage: boolean;
  navigate: CitizenNavigate;
  token: string;
  cities: Snapshot[];
  selectedCity?: number;
  onSignOut: () => void;
}) {
  const [cityId, setCityId] = useState<string>(selectedCity ? String(selectedCity) : "");
  const [description, setDescription] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [reports, setReports] = useState<IncidentRecord[]>([]);
  const [selectedReport, setSelectedReport] = useState<IncidentRecord | null>(null);
  const reportHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { reportHeading.current?.focus(); }, [selectedReport?.id]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!statusPage) return;
    const controller = new AbortController();
    setLoading(true);
    const qs = statusFilter === "all" ? "" : `?status=${statusFilter}`;
    request<IncidentRecord[]>(`/incidents${qs}`, token, {signal: controller.signal})
      .then(rows => {
        if (!controller.signal.aborted) {
          setReports(rows);
          setSelectedReport(prev => (prev ? rows.find(r => r.id === prev.id) ?? null : null));
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) onSignOut();
        else setError(err instanceof Error ? err.message : "Couldn’t load your reports.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [statusPage, token, statusFilter, version, onSignOut]);

  const chosenCity = cities.find(c => String(c.city.id) === cityId)?.city;
  const center: [number, number] | undefined =
    chosenCity?.latitude !== null && chosenCity?.latitude !== undefined && chosenCity.longitude !== null && chosenCity.longitude !== undefined
      ? [chosenCity.latitude, chosenCity.longitude]
      : undefined;

  const parsedLat = latInput.trim() === "" ? null : Number(latInput);
  const parsedLng = lngInput.trim() === "" ? null : Number(lngInput);

  function handleCityChange(nextCityId: string) {
    setCityId(nextCityId);
    setLatInput("");
    setLngInput("");
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    if (parsedLat === null || parsedLng === null || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setError("Provide finite decimal latitude (-90 to 90) and longitude (-180 to 180).");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const created = await request<IncidentRecord>("/incidents", token, {
        method: "POST",
        body: JSON.stringify({
          city_id: Number(cityId),
          description: description.trim(),
          latitude: parsedLat,
          longitude: parsedLng,
        }),
      });
      setDescription("");
      setLatInput("");
      setLngInput("");
      setSelectedReport(null);
      setNotice(`Incident report #${created.id} submitted with status Pending.`);
      setVersion(v => v + 1);
      navigate("/reports/status");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignOut();
      else setError(err instanceof Error ? err.message : "Couldn’t submit incident report.");
    } finally {
      setBusy(false);
    }
  }

  const cityName = (id: number) => cities.find(c => c.city.id === id)?.city.name ?? `City #${id}`;

  return <div style={{display: "grid", gap: 20}}>
    {error && <p className="civic-alert-error" role="alert">{error}</p>}
    {notice && <p className="civic-alert-ok" role="status">{notice}</p>}

    <div>
      {!statusPage ? <section className="citizen-panel" aria-label="Report a pollution incident">
        <h2>Report a pollution or smog incident</h2>
        <form onSubmitCapture={validateForm} onSubmit={e => void submitReport(e)} style={{marginTop: 12}}>
          <label>City (required)
            <select value={cityId} onChange={e => handleCityChange(e.target.value)} required>
              <option value="" disabled>Select a city</option>
              {cities.map(({city}) => <option key={city.id} value={String(city.id)}>{city.name}</option>)}
            </select>
          </label>
          <Suspense fallback={<p role="status">Loading map picker…</p>}>
            <CoordinatePickerMap
              latitude={parsedLat}
              longitude={parsedLng}
              center={center}
              cityName={chosenCity?.name}
              onPick={(lat, lng) => {
                setLatInput(String(lat));
                setLngInput(String(lng));
              }}
            />
          </Suspense>
          <div style={{display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12}}>
            <label>Latitude (−90 to 90, required)
              <input type="number" step="any" min={-90} max={90} value={latInput}
                onChange={e => setLatInput(e.target.value)} required />
            </label>
            <label>Longitude (−180 to 180, required)
              <input type="number" step="any" min={-180} max={180} value={lngInput}
                onChange={e => setLngInput(e.target.value)} required />
            </label>
          </div>
          <label>Incident description (required, max 4000 characters)
            <textarea value={description} onChange={e => setDescription(e.target.value)}
              required maxLength={4000} placeholder="Describe observed smoke, crop/waste burning, industrial emission, or visibility hazard." />
          </label>
          <button disabled={busy}>{busy ? "Submitting…" : "Submit incident"}</button>
        </form>
      </section> : <section className="citizen-panel" aria-label="Your submitted reports" aria-busy={loading}>
        <div className="citizen-section-heading">
          <h2>Your incident reports</h2>
          <button type="button" className="secondary" disabled={loading} onClick={() => setVersion(v => v + 1)}>Refresh status</button>
          <label className="citizen-range">Status
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="pending">Pending</option>
              <option value="investigating">Investigating</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
        </div>
        {loading && <p role="status">Loading your reports…</p>}
        {!loading && reports.length === 0 && <p className="citizen-note">No incident reports found for this filter.</p>}
        {reports.length > 0 && <div className="civic-table-wrap">
          <table className="civic-table">
            <caption>Reports submitted by your account</caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">City</th>
                <th scope="col">Submitted (PKT)</th>
                <th scope="col">Status</th>
                <th scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {reports.map(r => <tr key={r.id} style={selectedReport?.id === r.id ? {background: "#eceef1"} : undefined}>
                <td>#{r.id}</td>
                <td>{cityName(r.city_id)}</td>
                <td>{timestamp(r.created_at)}</td>
                <td><StatusBadge status={r.status} /></td>
                <td>{r.status === "pending" ? <details><summary>Awaiting review</summary><p>{r.description}</p><p>{r.latitude}, {r.longitude}</p></details> : <button type="button" className="secondary" onClick={() => setSelectedReport(selectedReport?.id === r.id ? null : r)}>{selectedReport?.id === r.id ? "Close" : "View"}</button>}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}

        {selectedReport && selectedReport.status !== "pending" && (
          <div style={{marginTop: 16, paddingTop: 14, borderTop: "1px solid #d4d9df"}}>
            <h3 tabIndex={-1} ref={reportHeading}>Report #{selectedReport.id} · {cityName(selectedReport.city_id)}</h3>
            <p style={{marginTop: 6}}><StatusBadge status={selectedReport.status} /></p>
            <dl style={{display: "grid", gap: 6, margin: "8px 0"}}>
              <div><dt className="citizen-note">Submitted</dt><dd>{timestamp(selectedReport.created_at)}</dd></div>
              {selectedReport.updated_at && <div><dt className="citizen-note">Last updated</dt><dd>{timestamp(selectedReport.updated_at)}</dd></div>}
              {selectedReport.latitude !== null && selectedReport.longitude !== null && (
                <div><dt className="citizen-note">Location</dt><dd>{selectedReport.latitude.toFixed(5)}, {selectedReport.longitude.toFixed(5)}</dd></div>
              )}
            </dl>
            <p style={{whiteSpace: "pre-wrap", padding: 10, background: "#f8f9fa", border: "1px solid #d4d9df", borderRadius: 4}}>
              {selectedReport.description}
            </p>
          </div>
        )}
      </section>}
    </div>
  </div>;
}
