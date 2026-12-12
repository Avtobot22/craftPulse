import type { components, OpenCodes } from '@/shared/api'

type Count = Pick<
  OpenCodes<components['schemas']['MetricValue']>,
  'state' | 'value' | 'bound' | 'numerator'
>

// T02, T04, T05, T07 and T12 count known contributions in the numerator. The upper
// bound includes tasks whose history could still change the answer.
export function flowCount(point?: Count) {
  if (point?.state === 'ASSESSED' && point.value != null) {
    return {
      label: String(point.value),
      amount: point.value,
      maximum: point.value,
      bounded: false,
    }
  }
  if (point?.state !== 'BOUNDED' || !point.bound) return
  const { kind, value } = point.bound
  if (kind !== 'lower' && kind !== 'upper') return
  const known = point.numerator
  if (kind === 'upper' && known != null && known >= 0 && known <= value) {
    return {
      label: String(known) + '–' + String(value),
      amount: known,
      maximum: value,
      bounded: true,
    }
  }
  return {
    label: (kind === 'upper' ? '≤ ' : '≥ ') + String(value),
    amount: kind === 'upper' ? 0 : value,
    maximum: value,
    bounded: true,
  }
}

export function boundedFlowCount(metric: string, point: Count) {
  if (
    point.state !== 'BOUNDED' ||
    !['T02', 'T04', 'T05', 'T07', 'T12'].includes(metric)
  )
    return
  return flowCount(point)
}
