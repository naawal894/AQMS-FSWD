import type { Observation } from "../api";

export type HistorySeries = "observed" | "hawanama" | "estimated";
export type MetricKey = "aqi" | "pm25" | "pm10" | "no2" | "co";

export type MetricDefinition = {
  key: MetricKey;
  label: string;
  unit: string;
  shortUnit: string;
};

export type HourlySample = {
  bucket: number;
  time: number;
  value: number;
  recordedAt: string;
};

export type ComparableChange = {
  delta: number;
  previousValue: number;
  previousTime: number;
  elapsedHours: number;
  is24Hour: boolean;
};

export type HistorySummary = {
  count: number;
  windowHours: number;
  coveragePct: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  peakTime: number | null;
  latest: HourlySample | null;
  change: ComparableChange | null;
  aboveThreshold: number;
  threshold: number;
};

export type GapChartPoint = {
  time: number;
  value: number | null;
};

export const HOUR_MS = 3_600_000;

const pktDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Karachi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function parseUtcEpoch(value: string): number {
  return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`);
}

export function formatPktDateKey(epochMs: number): string {
  return pktDateFormatter.format(epochMs);
}

function readMetricValue(reading: Observation, metric: MetricKey): number | null {
  const raw = reading[metric];
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return raw;
}

export function hourlySamples(
  readings: readonly Observation[],
  metric: MetricKey = "aqi",
): HourlySample[] {
  const byBucket = new Map<number, HourlySample>();
  for (const reading of readings) {
    const time = parseUtcEpoch(reading.recorded_at);
    const value = readMetricValue(reading, metric);
    if (!Number.isFinite(time) || value === null) continue;
    const bucket = Math.floor(time / HOUR_MS);
    const existing = byBucket.get(bucket);
    if (!existing || time >= existing.time) {
      byBucket.set(bucket, {
        bucket,
        time,
        value,
        recordedAt: reading.recorded_at,
      });
    }
  }
  return Array.from(byBucket.values()).sort((a, b) => a.time - b.time);
}

function computeComparableChange(sorted: readonly HourlySample[]): ComparableChange | null {
  if (sorted.length < 2) return null;
  const latest = sorted[sorted.length - 1];
  let bestPrior: HourlySample | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const candidate = sorted[i];
    const diff = latest.bucket - candidate.bucket;
    if (diff >= 23 && diff <= 25) {
      const distance = Math.abs(diff - 24);
      if (distance < bestDistance || (distance === bestDistance && bestPrior && candidate.time > bestPrior.time)) {
        bestPrior = candidate;
        bestDistance = distance;
      }
    }
  }
  if (bestPrior) {
    return {
      delta: latest.value - bestPrior.value,
      previousValue: bestPrior.value,
      previousTime: bestPrior.time,
      elapsedHours: Math.round((latest.time - bestPrior.time) / HOUR_MS),
      is24Hour: true,
    };
  }
  const previous = sorted[sorted.length - 2];
  const rawHours = (latest.time - previous.time) / HOUR_MS;
  const elapsedHours = rawHours < 1 ? Math.round(rawHours * 10) / 10 : Math.max(1, Math.round(rawHours));
  return {
    delta: latest.value - previous.value,
    previousValue: previous.value,
    previousTime: previous.time,
    elapsedHours,
    is24Hour: false,
  };
}

export function summarizeHistory(
  samples: readonly HourlySample[],
  windowHours: number,
  threshold = 150,
): HistorySummary {
  const safeWindow = Math.max(1, windowHours);
  if (samples.length === 0) {
    return {
      count: 0,
      windowHours: safeWindow,
      coveragePct: 0,
      min: null,
      max: null,
      mean: null,
      peakTime: null,
      latest: null,
      change: null,
      aboveThreshold: 0,
      threshold,
    };
  }

  const sorted = samples.slice().sort((a, b) => a.time - b.time);
  let min = sorted[0].value;
  let max = sorted[0].value;
  let peakTime = sorted[0].time;
  let sum = 0;
  let aboveThreshold = 0;

  for (const sample of sorted) {
    sum += sample.value;
    if (sample.value < min) min = sample.value;
    if (sample.value > max) {
      max = sample.value;
      peakTime = sample.time;
    }
    if (sample.value > threshold) aboveThreshold += 1;
  }

  const count = sorted.length;
  return {
    count,
    windowHours: safeWindow,
    coveragePct: Math.min(100, Math.round((count / safeWindow) * 100)),
    min,
    max,
    mean: sum / count,
    peakTime,
    latest: sorted[count - 1],
    change: computeComparableChange(sorted),
    aboveThreshold,
    threshold,
  };
}

export function availableMetrics(
  readings: readonly Observation[],
  series: HistorySeries,
): MetricDefinition[] {
  const aqiLabel = series === "estimated" ? "Estimated AQI" : "Observed AQI";
  const metrics: MetricDefinition[] = [
    { key: "aqi", label: aqiLabel, unit: "US AQI", shortUnit: "US AQI" },
  ];
  if (series === "estimated") return metrics;

  if (series === "hawanama") {
    if (readings.some(reading => readMetricValue(reading, "pm25") !== null)) {
      metrics.push({
        key: "pm25",
        label: "PM2.5 concentration",
        unit: "µg/m³",
        shortUnit: "µg/m³",
      });
    }
    return metrics;
  }

  const waqiSpecs: readonly { key: Exclude<MetricKey, "aqi">; label: string }[] = [
    { key: "pm25", label: "PM2.5" },
    { key: "pm10", label: "PM10" },
    { key: "no2", label: "NO₂" },
    { key: "co", label: "CO" },
  ];
  for (const spec of waqiSpecs) {
    if (readings.some(reading => readMetricValue(reading, spec.key) !== null)) {
      metrics.push({
        key: spec.key,
        label: spec.label,
        unit: "WAQI sub-index",
        shortUnit: "sub-index",
      });
    }
  }
  return metrics;
}

export function insertGapBreaks(
  samples: readonly HourlySample[],
  maxGapHours = 1,
): GapChartPoint[] {
  if (samples.length === 0) return [];
  const sorted = samples.slice().sort((a, b) => a.time - b.time);
  const output: GapChartPoint[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    if (i > 0) {
      const previous = sorted[i - 1];
      if (current.bucket - previous.bucket > maxGapHours) {
        output.push({ time: previous.time + HOUR_MS, value: null });
      }
    }
    output.push({ time: current.time, value: current.value });
  }
  return output;
}

export type ComparisonInput = {
  id: number;
  name: string;
  color: string;
  samples: readonly HourlySample[];
};

export type ComparisonCityStats = {
  id: number;
  name: string;
  color: string;
  totalSamples: number;
  latest: HourlySample | null;
  overlapCount: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  peakTime: number | null;
  aboveThreshold: number | null;
  change: ComparableChange | null;
};

export type ComparisonResult = {
  threshold: number;
  commonBuckets: number[];
  cities: ComparisonCityStats[];
  ranking: number[];
};

export function compareCityHistories(
  series: readonly ComparisonInput[],
  threshold = 150,
): ComparisonResult {
  const populated = series.filter(item => item.samples.length > 0);
  let commonBuckets: number[] = [];
  if (populated.length >= 2) {
    const firstSet = new Set(populated[0].samples.map(sample => sample.bucket));
    for (let i = 1; i < populated.length; i += 1) {
      const otherSet = new Set(populated[i].samples.map(sample => sample.bucket));
      for (const bucket of Array.from(firstSet)) {
        if (!otherSet.has(bucket)) firstSet.delete(bucket);
      }
    }
    commonBuckets = Array.from(firstSet).sort((a, b) => a - b);
  }
  const commonSet = new Set(commonBuckets);

  const cities: ComparisonCityStats[] = series.map(item => {
    const sorted = item.samples.slice().sort((a, b) => a.time - b.time);
    const latest = sorted.length > 0 ? sorted[sorted.length - 1] : null;
    if (commonSet.size === 0 || sorted.length === 0) {
      return {
        id: item.id,
        name: item.name,
        color: item.color,
        totalSamples: sorted.length,
        latest,
        overlapCount: 0,
        mean: null,
        min: null,
        max: null,
        peakTime: null,
        aboveThreshold: null,
        change: null,
      };
    }
    const overlapping = sorted.filter(sample => commonSet.has(sample.bucket));
    const summary = summarizeHistory(overlapping, Math.max(1, commonSet.size), threshold);
    return {
      id: item.id,
      name: item.name,
      color: item.color,
      totalSamples: sorted.length,
      latest,
      overlapCount: summary.count,
      mean: summary.mean,
      min: summary.min,
      max: summary.max,
      peakTime: summary.peakTime,
      aboveThreshold: summary.aboveThreshold,
      change: summary.change,
    };
  });

  const ranking = commonBuckets.length > 0
    ? cities
        .filter((city): city is ComparisonCityStats & { mean: number } => city.mean !== null)
        .slice()
        .sort((a, b) => a.mean - b.mean || a.name.localeCompare(b.name))
        .map(city => city.id)
    : [];

  return { threshold, commonBuckets, cities, ranking };
}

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
