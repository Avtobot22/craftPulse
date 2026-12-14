export { metricTitle } from './model/titles'
export { MetricValue } from './ui/metric-value'
export { formatValue, metricReason } from './model/reading'
export type { MetricValueProps } from './ui/metric-value'
export {
  isRevisionAccessDenied,
  metricDetailsLink,
  useMetricInspection,
  useMetricPoint,
  useMetricRevision,
} from './model/inspection'
export type { MetricInspection } from './model/inspection'
export { InspectionReturn, reportHistoryDepth } from './ui/inspection-return'
export { MetricTime } from './ui/metric-time'
export { MetricContext } from './ui/metric-context'
export { workDuration } from './model/work-duration'
export { flowCount, boundedFlowCount } from './model/task-flow'
export { MetricPointCard } from './ui/metric-point-card'
export {
  comparisonScale,
  percentileScale,
  visualReading,
} from './model/visualization'
export type { MetricHistory, MetricScale } from './model/visualization'
export { MetricComparison, MetricPeriodTable } from './ui/metric-comparison'
export type { ComparisonRow } from './ui/metric-comparison'
