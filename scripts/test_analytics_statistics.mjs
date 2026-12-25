import assert from "node:assert/strict";
import test from "node:test";
import {
  HOUR_MS,
  availableMetrics,
  compareCityHistories,
  detectStatisticalAnomaly,
  formatPktDateKey,
  hourlySamples,
  insertGapBreaks,
  persistenceErrorReduction,
  summarizeForecast,
  summarizeHistory,
} from "../frontend/src/analytics/statistics.ts";

function obs(recorded_at, aqi, overrides = {}) {
  return {
    aqi,
    recorded_at,
    fetched_at: recorded_at,
    source: "WAQI",
    dominant_pollutant: null,
    pm25: null,
    pm10: null,
    no2: null,
    co: null,
    ...overrides,
  };
}

test("empty input produces null metrics and zero coverage", () => {
  const summary = summarizeHistory([], 72);
  assert.equal(summary.count, 0);
  assert.equal(summary.windowHours, 72);
  assert.equal(summary.coveragePct, 0);
  assert.equal(summary.min, null);
  assert.equal(summary.max, null);
  assert.equal(summary.mean, null);
  assert.equal(summary.peakTime, null);
  assert.equal(summary.latest, null);
  assert.equal(summary.change, null);
  assert.equal(summary.aboveThreshold, 0);
  assert.deepEqual(insertGapBreaks([]), []);
});

test("single-point sample sets min/max/mean and leaves change null", () => {
  const samples = hourlySamples([obs("2026-12-25T10:15:00Z", 180)]);
  const summary = summarizeHistory(samples, 24);
  assert.equal(summary.count, 1);
  assert.equal(summary.coveragePct, 4);
  assert.equal(summary.min, 180);
  assert.equal(summary.max, 180);
  assert.equal(summary.mean, 180);
  assert.equal(summary.peakTime, Date.parse("2026-12-25T10:15:00Z"));
  assert.equal(summary.change, null);
  assert.equal(summary.aboveThreshold, 1);
});

test("all-zero readings are preserved honestly", () => {
  const samples = hourlySamples([
    obs("2026-12-25T08:00:00Z", 0),
    obs("2026-12-25T09:00:00Z", 0),
  ]);
  const summary = summarizeHistory(samples, 24);
  assert.equal(summary.count, 2);
  assert.equal(summary.min, 0);
  assert.equal(summary.max, 0);
  assert.equal(summary.mean, 0);
  assert.equal(summary.aboveThreshold, 0);
  assert.ok(summary.change);
  assert.equal(summary.change.delta, 0);
});

test("duplicate UTC hour buckets keep the latest timestamp in each hour", () => {
  const samples = hourlySamples([
    obs("2026-12-25T10:05:00Z", 110),
    obs("2026-12-25T10:55:00Z", 145),
    obs("2026-12-25T10:30:00Z", 120),
    obs("2026-12-25T11:00:00Z", NaN),
    obs("2026-12-25T12:00:00Z", 160),
  ]);
  assert.equal(samples.length, 2);
  assert.equal(samples[0].value, 145);
  assert.equal(samples[1].value, 160);
});

test("out-of-order input is sorted ascending and tied maximum keeps earliest time", () => {
  const samples = hourlySamples([
    obs("2026-12-25T12:00:00Z", 250),
    obs("2026-12-25T09:00:00Z", 250),
    obs("2026-12-25T11:00:00Z", 150),
    obs("2026-12-25T10:00:00Z", 100),
  ]);
  const summary = summarizeHistory(samples, 24, 150);
  assert.equal(summary.count, 4);
  assert.equal(summary.peakTime, Date.parse("2026-12-25T09:00:00Z"));
  assert.equal(summary.aboveThreshold, 2);
  assert.equal(summary.latest?.time, Date.parse("2026-12-25T12:00:00Z"));
  assert.ok(summary.change);
  assert.equal(summary.change.is24Hour, false);
  assert.equal(summary.change.delta, 100);
  assert.equal(summary.change.elapsedHours, 1);
});

test("insertGapBreaks breaks lines across missing hours without altering consecutive hours", () => {
  const samples = hourlySamples([
    obs("2026-12-25T01:00:00Z", 100),
    obs("2026-12-25T02:00:00Z", 110),
    obs("2026-12-25T05:00:00Z", 140),
  ]);
  const chart = insertGapBreaks(samples);
  assert.equal(chart.length, 4);
  assert.equal(chart[0].value, 100);
  assert.equal(chart[1].value, 110);
  assert.deepEqual(chart[2], {
    time: Date.parse("2026-12-25T02:00:00Z") + HOUR_MS,
    value: null,
  });
  assert.equal(chart[3].value, 140);
});

test("24-hour comparable change matches prior-day bucket when present", () => {
  const samples = hourlySamples([
    obs("2026-12-24T10:00:00Z", 120),
    obs("2026-12-25T08:00:00Z", 190),
    obs("2026-12-25T10:00:00Z", 170),
  ]);
  const summary = summarizeHistory(samples, 48);
  assert.ok(summary.change);
  assert.equal(summary.change.is24Hour, true);
  assert.equal(summary.change.delta, 50);
  assert.equal(summary.change.previousValue, 120);
  assert.equal(summary.change.elapsedHours, 24);
});

test("formatPktDateKey handles UTC+5 day rollover correctly", () => {
  assert.equal(formatPktDateKey(Date.parse("2026-12-25T18:30:00Z")), "2026-12-25");
  assert.equal(formatPktDateKey(Date.parse("2026-12-25T19:30:00Z")), "2026-12-26");
});

test("availableMetrics preserves source-specific units honestly", () => {
  const cams = [obs("2026-12-25T10:00:00Z", 130, { source: "OPEN_METEO_CAMS", pm25: 55 })];
  assert.deepEqual(
    availableMetrics(cams, "estimated").map(m => [m.key, m.unit]),
    [["aqi", "US AQI"]],
  );

  const hawanama = [obs("2026-12-25T10:00:00Z", 210, { source: "PAQI_HAWANAMA", pm25: 135.4, pm10: 200 })];
  assert.deepEqual(
    availableMetrics(hawanama, "hawanama").map(m => [m.key, m.unit]),
    [
      ["aqi", "US AQI"],
      ["pm25", "µg/m³"],
    ],
  );

  const waqi = [obs("2026-12-25T10:00:00Z", 180, { source: "WAQI", pm25: 180, no2: 42 })];
  assert.deepEqual(
    availableMetrics(waqi, "observed").map(m => [m.key, m.unit]),
    [
      ["aqi", "US AQI"],
      ["pm25", "WAQI sub-index"],
      ["no2", "WAQI sub-index"],
    ],
  );
});

test("compareCityHistories intersects overlapping buckets accurately", () => {
  const a = hourlySamples([
    obs("2026-12-25T08:00:00Z", 100),
    obs("2026-12-25T09:00:00Z", 160),
  ]);
  const b = hourlySamples([
    obs("2026-12-25T09:00:00Z", 120),
    obs("2026-12-25T10:00:00Z", 180),
  ]);
  const result = compareCityHistories(
    [
      { id: 1, name: "City A", color: "#203b5d", samples: a },
      { id: 2, name: "City B", color: "#904319", samples: b },
    ],
    150,
  );
  assert.equal(result.commonBuckets.length, 1);
  assert.equal(result.cities[0].mean, 160);
  assert.equal(result.cities[1].mean, 120);
  assert.equal(result.cities[0].aboveThreshold, 1);
  assert.equal(result.cities[1].aboveThreshold, 0);
  assert.deepEqual(result.ranking, [2, 1]);
});

test("compareCityHistories omits ranking when overlap is empty or a city is missing", () => {
  const a = hourlySamples([obs("2026-12-25T08:00:00Z", 100)]);
  const b = hourlySamples([obs("2026-12-25T12:00:00Z", 180)]);
  const noOverlap = compareCityHistories([
    { id: 1, name: "City A", color: "#203b5d", samples: a },
    { id: 2, name: "City B", color: "#904319", samples: b },
  ]);
  assert.equal(noOverlap.commonBuckets.length, 0);
  assert.deepEqual(noOverlap.ranking, []);
  assert.equal(noOverlap.cities[0].latest?.value, 100);
  assert.equal(noOverlap.cities[1].latest?.value, 180);
  assert.equal(noOverlap.cities[0].mean, null);

  const singlePopulated = compareCityHistories([
    { id: 1, name: "City A", color: "#203b5d", samples: a },
    { id: 2, name: "City B", color: "#904319", samples: [] },
  ]);
  assert.deepEqual(singlePopulated.ranking, []);
  assert.equal(singlePopulated.cities[1].latest, null);
});

test("persistenceErrorReduction and summarizeForecast handle valid, worse, zero, and tied cases", () => {
  assert.equal(persistenceErrorReduction(15, 20), 25);
  assert.equal(persistenceErrorReduction(25, 20), -25);
  assert.equal(persistenceErrorReduction(15, 0), null);
  assert.equal(persistenceErrorReduction(15, null), null);
  assert.equal(persistenceErrorReduction(15, undefined), null);

  const band = (v) => (v <= 100 ? "Moderate" : v <= 150 ? "USG" : "Unhealthy");
  const summary = summarizeForecast(
    [
      { time: Date.parse("2026-12-25T10:00:00Z"), predictedAqi: 90 },
      { time: Date.parse("2026-12-25T11:00:00Z"), predictedAqi: 180 },
      { time: Date.parse("2026-12-25T12:00:00Z"), predictedAqi: 180 },
      { time: Date.parse("2026-12-25T13:00:00Z"), predictedAqi: 120 },
    ],
    band,
  );
  assert.equal(summary.pointCount, 4);
  assert.equal(summary.min, 90);
  assert.equal(summary.max, 180);
  assert.equal(summary.peakTime, Date.parse("2026-12-25T11:00:00Z"));
  assert.equal(summary.transitions.length, 2);
  assert.equal(summary.transitions[0].toBand, "Unhealthy");
  assert.equal(summary.transitions[1].toBand, "USG");
});

test("detectStatisticalAnomaly detects elevated rises and suppresses unreliable cases", () => {
  const baseStart = Date.parse("2026-12-24T10:00:00Z");
  const makeBaseline = (vals) => vals.map((v, i) => obs(new Date(baseStart + i * HOUR_MS).toISOString(), v));
  const nowMs = baseStart + 25 * HOUR_MS;

  const fluctuating = Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? 95 : 105));
  const elevated = detectStatisticalAnomaly(hourlySamples(makeBaseline([...fluctuating, 150])), nowMs);
  assert.equal(elevated.status, "elevated");
  assert.ok(elevated.zScore > 2);
  assert.equal(elevated.baselineCount, 24);

  const normal = detectStatisticalAnomaly(hourlySamples(makeBaseline([...fluctuating, 108])), nowMs);
  assert.equal(normal.status, "normal");

  const short = detectStatisticalAnomaly(
    hourlySamples(makeBaseline(fluctuating.slice(0, 12))),
    baseStart + 12 * HOUR_MS,
  );
  assert.equal(short.status, "suppressed");
  assert.equal(short.reason, "insufficient_baseline");

  const constant = detectStatisticalAnomaly(hourlySamples(makeBaseline([...Array(24).fill(100), 150])), nowMs);
  assert.equal(constant.status, "suppressed");
  assert.equal(constant.reason, "low_variance");

  const stale = detectStatisticalAnomaly(
    hourlySamples(makeBaseline([...fluctuating, 150])),
    nowMs + 20 * HOUR_MS,
  );
  assert.equal(stale.status, "suppressed");
  assert.equal(stale.reason, "stale");
});
