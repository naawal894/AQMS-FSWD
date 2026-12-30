export { HOUR_MS, parseUtcEpoch, formatPktDateKey, hourlySamples, summarizeHistory, availableMetrics, insertGapBreaks } from "./history-statistics.ts";
export type { HistorySeries, MetricKey, MetricDefinition, HourlySample, ComparableChange, HistorySummary, GapChartPoint } from "./history-statistics.ts";
export { compareCityHistories } from "./city-comparison-statistics.ts";
export type { ComparisonInput, ComparisonCityStats, ComparisonResult } from "./city-comparison-statistics.ts";
export { persistenceErrorReduction, summarizeForecast, detectStatisticalAnomaly } from "./forecast-statistics.ts";
export type { ForecastTransition, ForecastSummary, AnomalyResult } from "./forecast-statistics.ts";
