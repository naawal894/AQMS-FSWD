import { timestamp } from "./api";
import type { RequestApi } from "./api";
import { sourceLabel, useResource } from "./citizen-data";

export function PipelineStatus({cityId, api, revision}: {cityId: number; api: RequestApi; revision: number}) {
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
