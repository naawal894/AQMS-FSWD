import assert from "node:assert/strict";
import test from "node:test";
import { persistenceErrorReduction, summarizeForecast } from "../frontend/src/analytics/statistics.ts";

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
