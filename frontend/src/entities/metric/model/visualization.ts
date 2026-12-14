import { formatValue, metricNumber, metricReading } from './reading'
import type { Value } from './reading'
import { workDuration } from './work-duration'

export interface MetricHistory {
  points: readonly { point_start: string; value: Value }[]
  selected: string
  step: string | null
  timeZone: string
  domain?: readonly string[]
  onSelect?: (start: string) => void
}

export interface MetricScale {
  unit: string
  maximum: number
  label: string
}

function percentage(unit: string) {
  return unit === 'ratio' || unit === 'percent' || unit === '%'
}

function amount(value: Value) {
  if (
    value.state !== 'ASSESSED' ||
    value.value === null ||
    !Number.isFinite(value.value)
  )
    return null
  if (percentage(value.unit) && !(value.denominator && value.denominator > 0))
    return null
  return value.value
}

// Only the caller knows which populations can share a scale.
export function comparisonScale(values: Value[]): MetricScale | undefined {
  const valid = values.filter(
    (v): v is Value & { value: number } => amount(v) !== null,
  )
  const unit = valid[0]?.unit
  if (
    !unit ||
    percentage(unit) ||
    valid.length < 2 ||
    valid.some((v) => v.unit !== unit || v.value < 0)
  )
    return
  const maximum = valid.reduce((max, v) => Math.max(max, v.value), 0)
  return maximum > 0 ? { maximum, unit, label: 'Максимум в группе' } : undefined
}

export function barScale(value: Value, scale?: MetricScale) {
  const n = amount(value)
  if (n === null || n < 0) return
  const { unit } = value
  const limit = percentage(unit)
    ? { maximum: unit === 'ratio' ? 1 : 100, unit, label: 'Полная шкала' }
    : scale
  if (
    limit?.unit !== unit ||
    limit.maximum <= 0 ||
    !Number.isFinite(limit.maximum)
  )
    return
  if (n > limit.maximum && percentage(unit)) return
  return {
    fraction: n / Math.max(n, limit.maximum),
    marker: limit.maximum < n ? limit.maximum / n : undefined,
    caption: limit.label + ' · ' + formatValue(limit.maximum, unit),
  }
}

// Calendar boundaries use the report time zone, including months of
// different lengths and 23/25-hour days. Unknown steps stay disconnected.
function calendarIndex(step: string | null, timeZone: string) {
  if (step !== 'month' && step !== 'day' && step !== 'week')
    return (ms: number) => ms
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
  return (ms: number) => {
    const [month, day, year] = formatter.format(ms).split('/')
    if (step === 'month') return Number(year) * 12 + Number(month)
    return (
      Date.UTC(Number(year), Number(month) - 1, Number(day)) /
      86400000 /
      (step === 'week' ? 7 : 1)
    )
  }
}

export function percentileScale(
  rows: readonly {
    metric_id: string
    estimator?: string | null
    group?: string | null
    value: Value
  }[],
  row: (typeof rows)[number],
) {
  const isQuantile = (item: typeof row) =>
    /^p[0-9]{1,2}$/u.test(item.estimator ?? '')
  if (!isQuantile(row)) return
  return comparisonScale(
    rows
      .filter(
        (item) =>
          item.metric_id === row.metric_id &&
          item.group === row.group &&
          isQuantile(item),
      )
      .map((item) => item.value),
  )
}

function difference(delta: number, unit: string) {
  if (delta === 0) return 'Без изменений'
  const absolute = Math.abs(delta)
  const signed = delta > 0 ? '+' : '−'
  if (percentage(unit)) {
    const pp = absolute * (unit === 'ratio' ? 100 : 1)
    return signed + (pp < 0.005 ? '< 0,01' : metricNumber.format(pp)) + ' п. п.'
  }
  return (
    signed +
    (unit === 'seconds' ? workDuration(absolute) : formatValue(absolute, unit))
  )
}

export function metricTrend(history: MetricHistory, unit: string) {
  const { points, selected, step, timeZone, domain } = history
  if (points.length < 2) return
  const byTime = new Map(
    points.map((point) => [Date.parse(point.point_start), point]),
  )
  const times = [
    ...new Set([
      ...(domain?.map((x) => Date.parse(x)) ?? []),
      ...byTime.keys(),
    ]),
  ].sort((a, b) => a - b)
  const first = times[0]
  const last = times.at(-1)
  if (first === undefined || last === undefined || first === last) return
  const index = calendarIndex(step, timeZone)
  const ticks = times.map(index)
  const startTick = index(first)
  const span = index(last) - startTick
  if (!(span > 0)) return
  const known = step === 'day' || step === 'week' || step === 'month'
  const samples = times.map((time, i) => {
    const point = byTime.get(time)
    const value = point?.value
    const n = value?.unit === unit ? amount(value) : null
    const previous = ticks[i - 1]
    const tick = ticks[i] ?? index(time)
    const start =
      point?.point_start ?? domain?.find((x) => Date.parse(x) === time)
    return {
      point,
      time,
      start,
      n,
      x: (tick - startTick) / span,
      adjacent:
        known &&
        previous !== undefined &&
        Math.abs(tick - previous - 1) < 0.00001,
    }
  })
  const numbers = samples.flatMap(({ n }) => (n === null ? [] : [n]))
  if (numbers.length < 2) return
  const selectedTime = Date.parse(selected)
  const current = samples.findIndex((s) => s.time === selectedTime)
  const now = samples[current]
  const before = samples[current - 1]
  const delta =
    now?.adjacent && now.n !== null && before && before.n !== null
      ? difference(now.n - before.n, unit)
      : undefined
  return {
    samples,
    current,
    delta,
    minimum: numbers.reduce((a, b) => Math.min(a, b), 0),
    maximum: numbers.reduce((a, b) => Math.max(a, b), 0),
    hasGaps: samples.some((s, i) => s.n === null || (i > 0 && !s.adjacent)),
    small: before?.point?.value.low_sample && delta !== undefined,
  }
}

export function preciseReading(value: Value, metricId?: string) {
  const reading = metricReading(value, metricId)
  if (!reading.measured || value.state === 'BOUNDED' || value.value === null)
    return reading.label
  const exact = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 16 })
  if (value.unit === 'seconds') return exact.format(value.value) + ' с'
  if (percentage(value.unit))
    return exact.format(value.value * (value.unit === 'ratio' ? 100 : 1)) + ' %'
  return (
    exact.format(value.value) +
    ' ' +
    (value.unit === 'count' ? 'шт.' : value.unit)
  )
}

export function visualReading(value: Value, metricId?: string) {
  const reading = metricReading(value, metricId)
  if (
    value.unit === 'seconds' &&
    reading.measured &&
    value.value !== null &&
    reading.state !== 'BOUNDED'
  ) {
    return { ...reading, label: workDuration(value.value) }
  }
  return reading
}
