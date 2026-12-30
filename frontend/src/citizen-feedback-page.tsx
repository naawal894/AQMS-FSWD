import { validateForm } from "./input-validation";
import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request } from "./api";
import type { Region } from "./api";

const RATING_LABELS: [number, string][] = [
  [5, "5 — Very satisfied"],
  [4, "4 — Satisfied"],
  [3, "3 — Neutral"],
  [2, "2 — Dissatisfied"],
  [1, "1 — Very dissatisfied"],
];

export function CitizenFeedbackPage({token, regions, onSignOut}: {
  token: string;
  regions: Region[];
  onSignOut: () => void;
}) {
  const [regionId, setRegionId] = useState("");
  const [rating, setRating] = useState<number>(4);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/feedback", token, {
        method: "POST",
        body: JSON.stringify({region_id: Number(regionId), rating, comment: comment.trim()}),
      });
      setRegionId("");
      setRating(4);
      setComment("");
      setNotice("Feedback submitted.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSignOut();
      else setError(err instanceof Error ? err.message : "Couldn’t submit feedback.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="citizen-panel" style={{maxWidth: 640}} aria-label="Regional response feedback">
    <h2>Rate a regional environmental response</h2>
    <p className="citizen-note" style={{marginTop: 4}}>
      Ratings are aggregated by region for national oversight while keeping your identity and comment private.
    </p>
    {error && <p className="civic-alert-error" role="alert" style={{marginTop: 10}}>{error}</p>}
    {notice && <p className="civic-alert-ok" role="status" style={{marginTop: 10}}>{notice}</p>}
    <form onSubmitCapture={validateForm} onSubmit={e => void submit(e)} style={{marginTop: 14}}>
      <label>Region (required)
        <select value={regionId} onChange={e => setRegionId(e.target.value)} required>
          <option value="" disabled>Select a region</option>
          {regions.map(r => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
        </select>
      </label>
      <div>
        <span style={{fontWeight: 650, fontSize: ".92rem"}}>Response rating (required)</span>
        <div className="civic-radio-list" role="radiogroup" aria-label="Rating from 1 to 5">
          {RATING_LABELS.map(([val, label]) => (
            <label key={val}>
              <input type="radio" name="rating" checked={rating === val} onChange={() => setRating(val)} />
              {label}
            </label>
          ))}
        </div>
      </div>
      <label>Comment (optional, max 4000 characters)
        <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={4000} />
      </label>
      <button disabled={busy || !regionId}>{busy ? "Submitting…" : "Send feedback"}</button>
    </form>
  </section>;
}
