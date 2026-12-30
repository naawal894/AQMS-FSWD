import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { timestamp } from "./api";
import type { Observation, Region, RequestApi, Snapshot } from "./api";
import { aqiBand, aqiBands } from "./citizen-data";
import { compareCityHistories, hourlySamples, insertGapBreaks } from "./analytics/statistics";
import type { HistorySeries, HourlySample } from "./analytics/statistics";
import {
  hourMs, seriesColors, dayTick, tick, TimeRange, SeriesPicker, seriesLabels, formatMetricValue, DataTable,
} from "./trend-controls";
import type { Series } from "./trend-controls";
import { ComparisonSummary } from "./comparison-summary";

export function CityComparison({api, cityOptions, regions, initialCityId}: {
  api: RequestApi; cityOptions: Snapshot["city"][]; regions?: Region[]; initialCityId?: number;
}) {
  const [selection, setSelection] = useState<number[]>(() =>
    initialCityId !== undefined && cityOptions.some(city => city.id === initialCityId) ? [initialCityId] : []
  );
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<HistorySeries>("hawanama");
  const [hours, setHours] = useState(72);
  const [threshold, setThreshold] = useState(150);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    items: {id: number; name: string; color: string; samples: HourlySample[]}[];
    failed: string[];
    window: [number, number];
  }>();
  const key = [hours, retry, source, ...selection].join("/");
  useEffect(() => {
    if (selection.length < 2) return;
    const controller = new AbortController();
    const end = Date.now();
    const start = end - hours * hourMs;
    const selected = selection.map(id => cityOptions.find(city => city.id === id)).filter(city => city !== undefined);
    Promise.allSettled(selected.map(city => api<Observation[]>(
      `/cities/${city.id}/history?hours=${hours}&series=${source}`, {signal: controller.signal},
    ))).then(results => {
      if (controller.signal.aborted) return;
      const failed: string[] = [];
      const items: {id: number; name: string; color: string; samples: HourlySample[]}[] = [];
      results.forEach((item, index) => {
        const city = selected[index];
        const name = comparisonLabel(city, cityOptions, regions);
        if (item.status === "rejected") failed.push(name);
        else {
          const samples = hourlySamples(item.value, "aqi")
            .filter(sample => sample.time >= start && sample.time <= end);
          items.push({id: city.id, name, color: seriesColors[index], samples});
        }
      });
      setResult({key, items, failed, window: [start, end]});
    });
    return () => controller.abort();
  }, [api, cityOptions, hours, key, regions, selection, source]);

  const current = result?.key === key ? result : undefined;
  const query = search.trim().toLowerCase();
  const filteredOptions = cityOptions.filter(city => {
    if (!query) return true;
    const label = comparisonLabel(city, cityOptions, regions).toLowerCase();
    return label.includes(query);
  });

  const comparison = current ? compareCityHistories(current.items, threshold) : undefined;
  const populatedItems = current ? current.items.filter(item => item.samples.length > 0) : [];
  const mergedRows = (() => {
    const byTime = new Map<number, Record<string, number | null>>();
    for (const item of populatedItems) {
      const broken = insertGapBreaks(item.samples);
      for (const pt of broken) {
        const row = byTime.get(pt.time) ?? {time: pt.time};
        row[`c_${item.id}`] = pt.value;
        byTime.set(pt.time, row);
      }
    }
    return Array.from(byTime.values()).sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  })();
  const maxVal = populatedItems.reduce((acc, item) => Math.max(acc, ...item.samples.map(s => s.value)), 100);
  const yMax = Math.max(100, Math.ceil(maxVal * 1.12));
  const bandAreas = aqiBands.reduce<{y1: number; y2: number; color: string; label: string}[]>((acc, band, index) => {
    const y1 = index === 0 ? 0 : aqiBands[index - 1].max;
    if (y1 >= yMax) return acc;
    acc.push({y1, y2: Math.min(band.max, yMax), color: band.color, label: band.label});
    return acc;
  }, []);
  const tickFmt = hours >= 720 ? dayTick : tick;
  const tableSeries: Series[] = populatedItems.map(item => ({
    name: item.name,
    color: item.color,
    points: item.samples.map(s => ({time: s.time, aqi: s.value})),
  }));

  return <section className="citizen-panel" aria-label="City comparison">
    <div className="citizen-section-heading">
      <h2>{source === "estimated" ? "Estimated" : "Observed"} AQI by city</h2>
      <div className="comparison-controls">
        <TimeRange hours={hours} onChange={setHours} />
        <label className="citizen-range">Threshold
          <select value={threshold} onChange={event => setThreshold(Number(event.target.value))}>
            {[100, 150, 200, 300].map(val => <option key={val} value={val}>&gt; {val} AQI</option>)}
          </select>
        </label>
      </div>
    </div>
    <SeriesPicker series={source} onChange={setSource} />
    {selection.length > 0 && <ul className="comparison-pills" aria-label="Selected cities">
      {selection.map((id, index) => {
        const city = cityOptions.find(item => item.id === id);
        if (!city) return null;
        return <li key={id}>
          <span className="comparison-dot" style={{backgroundColor: seriesColors[index]}} aria-hidden="true" />
          <span>{comparisonLabel(city, cityOptions, regions)}</span>
          <button
            type="button"
            className="comparison-pill-remove"
            aria-label={`Remove ${city.name}`}
            onClick={() => setSelection(selection.filter(val => val !== id))}
          >
            ×
          </button>
        </li>;
      })}
    </ul>}
    <details className="citizen-comparison-picker" open={selection.length < 2}>
      <summary>Choose cities ({selection.length} of 4 selected)</summary>
      <label className="comparison-search">
        <span>Filter cities</span>
        <input
          type="search" maxLength={120}
          value={search}
          placeholder="Search city name…"
          onChange={event => setSearch(event.target.value)}
        />
      </label>
      <div className="citizen-checkboxes">
        {filteredOptions.map(city => <label key={city.id}>
          <input type="checkbox" checked={selection.includes(city.id)} disabled={selection.length >= 4 && !selection.includes(city.id)}
            onChange={event => setSelection(event.target.checked ? [...selection, city.id] : selection.filter(id => id !== city.id))} />
          {" "}{comparisonLabel(city, cityOptions, regions)}
        </label>)}
        {filteredOptions.length === 0 && <p className="citizen-note">No cities match “{search}”.</p>}
      </div>
    </details>
    {selection.length < 2 && <p className="citizen-note">{cityOptions.length < 2
      ? "Your monitoring scope has fewer than two cities. Open your overview for city history."
      : "Choose two to four cities to compare."}</p>}
    {selection.length >= 2 && !current && <p role="status">Loading observations…</p>}
    {current?.failed.length ? <p role="alert">Couldn’t load {current.failed.join(", ")}.{" "}
      <button className="secondary" onClick={() => setRetry(value => value + 1)}>Try again</button>
    </p> : null}
    {current?.items.filter(item => item.samples.length === 0).map(item =>
      <p className="citizen-note" key={item.id}>No {seriesLabels[source]} data for {item.name} in this time range.</p>)}
    {comparison && current && current.items.length > 0 &&
      <ComparisonSummary comparison={comparison} source={source} threshold={threshold} />}
    {populatedItems.length > 0 && current && <>
      <p className="citizen-note">
        {source === "estimated" ? "Each point is a CAMS model estimate." : "Each point is based on measured station data."}{" "}
        Gaps stay disconnected. Times are in PKT.
      </p>
      <ul className="citizen-series-key">
        {populatedItems.map(item => <li key={item.id}><span style={{backgroundColor: item.color}} />{item.name}</li>)}
      </ul>
      <div className="citizen-chart">
        <ResponsiveContainer>
          <LineChart data={mergedRows} margin={{top: 8, right: 12, bottom: 6, left: 0}}>
            <CartesianGrid stroke="#d4d9df" vertical={false} />
            {bandAreas.map(area => (
              <ReferenceArea key={area.label} y1={area.y1} y2={area.y2} fill={area.color} fillOpacity={0.07} ifOverflow="hidden" />
            ))}
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={current.window}
              minTickGap={38}
              tick={{fontSize: 12}}
              tickFormatter={value => tickFmt.format(Number(value))}
            />
            <YAxis width={46} domain={[0, yMax]} tick={{fontSize: 12}} />
            <Tooltip
              labelFormatter={value => timestamp(new Date(Number(value)).toISOString())}
              formatter={(value, name) => {
                if (typeof value !== "number" || !Number.isFinite(value)) return ["No reading", name];
                const band = aqiBand(value);
                return [band ? `${formatMetricValue(value)} US AQI · ${band.label}` : `${formatMetricValue(value)} US AQI`, name];
              }}
            />
            {populatedItems.map(item => (
              <Line
                key={item.id}
                type="monotone"
                dataKey={`c_${item.id}`}
                name={item.name}
                stroke={item.color}
                strokeWidth={2.2}
                dot={{r: item.samples.length > 60 ? 1.5 : 3}}
                activeDot={{r: 5}}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataTable series={tableSeries} column={source === "estimated" ? "Estimated AQI" : "Observed AQI"} />
    </>}
  </section>;
}

function comparisonLabel(city: Snapshot["city"], choices: Snapshot["city"][], regions?: Region[]) {
  if (!choices.some(other => other.id !== city.id && other.name === city.name)) return city.name;
  const region = regions?.find(item => item.id === city.region_id);
  return `${city.name} · ${region?.name ?? "City #" + city.id}`;
}
