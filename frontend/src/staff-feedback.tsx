import type { Region, RequestApi } from "./api";
import { useResource } from "./citizen-data";

type FeedbackSummary = { region_id: number; count: number; average_rating: number };

export function SuperAdminFeedback({api, regions, revision}: {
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
