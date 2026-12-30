import type { HourlySample, ComparableChange } from "./history-statistics.ts";
import { summarizeHistory } from "./history-statistics.ts";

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
