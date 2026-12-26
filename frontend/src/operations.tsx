import { useEffect, useState } from "react";
import { timestamp, type RequestApi } from "./api";
import { sourceLabel, useResource } from "./citizen-data";
import "./operations.css";

type Overview = {
  checked: string; total: number; current: number; expiring: number; missing: number;
  providers: Record<string, {count: number; latest: string}>;
  worker: string; cycles: {at: string; stages: Record<string, string>}[];
  requests: number; p95: number | null; errors: number;
  redis: string; hits: number; misses: number; bypass: number;
};

export default function Operations({api, revision}: {api: RequestApi; revision: number}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) setTick(n => n + 1); }, 30000);
    return () => window.clearInterval(timer);
  }, []);
  const result = useResource<Overview>(api, "/admin/operations", revision + tick);
  const m = result.data;
  if (!m) return result.error
    ? <p role="alert">Couldn’t read operations data. <button onClick={() => setTick(n => n + 1)}>Retry</button></p>
    : <p role="status">Checking the network…</p>;
  const available = m.total - m.missing;
  const checks = m.hits + m.misses;
  const last = m.cycles[0];
  return <div className="ops">
    {result.stale && <p role="alert">Refresh failed. Showing the previous check.</p>}
    <section className="ops-summary">
      <div><span>Forecast coverage</span>
        <h2>{available} <small>of {m.total} cities</small></h2>
        <div className="ops-track" aria-hidden="true">
          <span style={{flex:m.current}}/><span style={{flex:m.expiring}}/><span style={{flex:m.missing}}/>
        </div>
        <div className="ops-key"><span>{m.current} current</span><span>{m.expiring} expire within 1h</span><span>{m.missing} unavailable</span></div>
      </div>
      <div><span>Last checked</span><strong>{timestamp(m.checked)}</strong><span>Updates every 30 seconds</span></div>
    </section>
    <section className="citizen-panel">
      <h2>API performance</h2>
      <p className="citizen-note">Last five minutes · Up to 1,000 calls · {m.redis === "connected" ? "All replicas" : "This API instance"}</p>
      <dl className="ops-stats">
        <div><dt>Requests</dt><dd>{m.requests}</dd></div>
        <div><dt>95th percentile</dt><dd>{m.p95 === null ? "—" : m.p95+" ms"}</dd></div>
        <div><dt>Server errors</dt><dd>{m.errors}</dd></div>
        <div><dt>History cache hits</dt><dd>{checks ? Math.round(m.hits*100/checks)+"%" : "—"}</dd></div>
      </dl>
      <p>Redis {m.redis} · {m.hits} hits · {m.misses} misses · {m.bypass} bypassed</p>
    </section>
    <section className="citizen-panel">
      <h2>Source coverage</h2>
      <p className="citizen-note">Cities with readings in the last three hours</p>
      {["WAQI","PAQI_HAWANAMA","OPEN_METEO_CAMS"].map(key => {
        const p = m.providers[key];
        return <div className="ops-provider" key={key}>
          <strong>{sourceLabel(key)}</strong>
          <progress aria-label={sourceLabel(key)} max={m.total || 1} value={p?.count || 0} />
          <span>{p?.count || 0} cities</span><small>{p ? timestamp(p.latest) : "No recent readings"}</small>
        </div>;
      })}
    </section>
    <section className="citizen-panel">
      <h2>Worker · {m.worker}</h2>
      {last ? <>
        <p>Last completed cycle · {timestamp(last.at)}</p>
        <div className="ops-key">{Object.entries(last.stages).map(([key,value]) =>
          <span className="ops-stage" data-state={value} key={key}>{key} · {value}</span>)}</div>
        <details><summary>Recent cycles</summary>
          {m.cycles.map(c => <p key={c.at}>{timestamp(c.at)} · {Object.entries(c.stages).filter(([,v]) => v !== "ok").map(([k,v])=>k+" "+v).join(", ") || "All stages completed"}</p>)}
        </details>
      </> : <p>{m.redis === "connected" ? "Waiting for the first cycle to finish." : "Shared telemetry is offline. Check the worker directly."}</p>}
    </section>
  </div>;
}
