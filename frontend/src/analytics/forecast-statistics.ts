import type { HourlySample } from "./history-statistics.ts";
import { HOUR_MS } from "./history-statistics.ts";

export type ForecastTransition = {
  time: number;
  fromBand: string;
  toBand: string;
  predictedAqi: number;
};

export type ForecastSummary = {
  pointCount: number;
  min: number | null;
  max: number | null;
  peakTime: number | null;
  initialBand: string | null;
  transitions: ForecastTransition[];
};

export function persistenceErrorReduction(
  modelMae: number,
  persistenceMae?: number | null,
): number | null {
  if (
    typeof modelMae !== "number" ||
    !Number.isFinite(modelMae) ||
    typeof persistenceMae !== "number" ||
    !Number.isFinite(persistenceMae) ||
    persistenceMae <= 0
  ) {
    return null;
  }
  return ((persistenceMae - modelMae) / persistenceMae) * 100;
}

export function summarizeForecast(
  points: readonly { time: number; predictedAqi: number }[],
  bandLabel: (aqi: number) => string,
): ForecastSummary {
  const sorted = points
    .filter(pt => Number.isFinite(pt.time) && Number.isFinite(pt.predictedAqi))
    .slice()
    .sort((a, b) => a.time - b.time);

  if (sorted.length === 0) {
    return {
      pointCount: 0,
      min: null,
      max: null,
      peakTime: null,
      initialBand: null,
      transitions: [],
    };
  }

  let min = sorted[0].predictedAqi;
  let max = sorted[0].predictedAqi;
  let peakTime = sorted[0].time;
  const initialBand = bandLabel(sorted[0].predictedAqi);
  let previousBand = initialBand;
  const transitions: ForecastTransition[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const point = sorted[i];
    if (point.predictedAqi < min) min = point.predictedAqi;
    if (point.predictedAqi > max) {
      max = point.predictedAqi;
      peakTime = point.time;
    }
    if (i > 0) {
      const nextBand = bandLabel(point.predictedAqi);
      if (nextBand !== previousBand) {
        transitions.push({
          time: point.time,
          fromBand: previousBand,
          toBand: nextBand,
          predictedAqi: point.predictedAqi,
        });
        previousBand = nextBand;
      }
    }
  }

  return {
    pointCount: sorted.length,
    min,
    max,
    peakTime,
    initialBand,
    transitions,
  };
}

export type AnomalyResult =
  | { status: "suppressed"; reason: "empty" | "stale" | "insufficient_baseline" | "non_positive_mean" | "low_variance" }
  | {
      status: "normal" | "elevated";
      latest: HourlySample;
      baselineMean: number;
      baselineStdDev: number;
      baselineCount: number;
      zScore: number;
      deltaFromMean: number;
    };

export function detectStatisticalAnomaly(
  samples: readonly HourlySample[],
  nowMs = Date.now(),
  staleMaxHours = 6,
): AnomalyResult {
  if (samples.length === 0) return { status: "suppressed", reason: "empty" };
  const sorted = samples.slice().sort((a, b) => a.time - b.time);
  const latest = sorted[sorted.length - 1];
  if (nowMs - latest.time > staleMaxHours * HOUR_MS) {
    return { status: "suppressed", reason: "stale" };
  }

  const baseline = sorted.filter(
    sample => sample.bucket >= latest.bucket - 24 && sample.bucket <= latest.bucket - 1,
  );
  if (baseline.length < 18) {
    return { status: "suppressed", reason: "insufficient_baseline" };
  }

  const mean = baseline.reduce((sum, item) => sum + item.value, 0) / baseline.length;
  if (mean <= 0) return { status: "suppressed", reason: "non_positive_mean" };

  const variance = baseline.reduce((sum, item) => sum + (item.value - mean) ** 2, 0) / baseline.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev < 1) return { status: "suppressed", reason: "low_variance" };

  const deltaFromMean = latest.value - mean;
  const zScore = deltaFromMean / stdDev;
  return {
    status: zScore > 2 ? "elevated" : "normal",
    latest,
    baselineMean: mean,
    baselineStdDev: stdDev,
    baselineCount: baseline.length,
    zScore,
    deltaFromMean,
  };
}
