import type { components } from './generated/schema'
import { readMetricValue } from './read-fields'
import type { OpenCodes } from './read-fields'
import { readArray, readRecord, readString } from './response'

export function readScopedMetric(
  value: unknown,
): OpenCodes<components['schemas']['ScopedMetric']> {
  const raw = readRecord(value)
  return {
    metric_id: readString(raw.metric_id),
    ...(raw.estimator === undefined
      ? {}
      : { estimator: readString(raw.estimator) }),
    ...(raw.group === undefined ? {} : { group: readString(raw.group) }),
    value: readMetricValue(raw.value),
    evidence: readArray(raw.evidence, (item) => {
      const row = readRecord(item)
      return {
        id: readString(row.id),
        label: readString(row.label),
        ...(row.url === undefined ? {} : { url: readString(row.url) }),
      }
    }),
  }
}
