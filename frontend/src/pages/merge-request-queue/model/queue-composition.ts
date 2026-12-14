import type { MetricValueProps } from '@/entities/metric'
type Value = MetricValueProps['value']

// A05 counts all open ready MRs. A10 only includes MRs whose reviewer
// field is available. Never infer assignments from a rounded percentage.
export function queueComposition(queue?: Value, share?: Value) {
  if (
    queue?.state !== 'ASSESSED' ||
    queue.unit !== 'count' ||
    share?.state !== 'ASSESSED' ||
    share.unit !== 'ratio'
  )
    return
  const { numerator, denominator } = share
  const total = queue.value
  if (
    total === null ||
    numerator === null ||
    denominator === null ||
    share.value === null ||
    ![total, numerator, denominator].every(Number.isSafeInteger) ||
    numerator < 0 ||
    numerator > denominator ||
    denominator <= 0 ||
    denominator > total ||
    share.missing_count ||
    queue.missing_count ||
    total - denominator !== share.excluded_count
  )
    return
  return {
    total,
    without: numerator,
    assigned: denominator - numerator,
    unknown: total - denominator,
  }
}
