import { useMemo } from 'react'
import {
  barScale,
  metricTrend,
  preciseReading,
  visualReading,
} from '../model/visualization'
import type { MetricHistory, MetricScale } from '../model/visualization'
import type { Value } from '../model/reading'
import { FactBar } from '@/shared/ui'
import { TrendLine, useTrendCursor } from './trend-line'
import './metric-graphic.css'

interface Props {
  value: Value | undefined
  history?: MetricHistory | undefined
  scale?: MetricScale | undefined
  metricId?: string | undefined
  name?: string | undefined
}

export function MetricGraphic({
  value,
  history,
  scale,
  metricId,
  name,
}: Props) {
  const unit = value?.unit ?? history?.points[0]?.value.unit
  const trend = useMemo(
    () => (history && unit ? metricTrend(history, unit) : undefined),
    [history, unit],
  )
  if (history && trend)
    return (
      <Sparkline
        trend={trend}
        history={history}
        name={name}
        metricId={metricId}
      />
    )
  const bar = value && barScale(value, scale)
  return bar ? (
    <FactBar
      value={bar.fraction}
      maximum={bar.marker ?? 1}
      kind={bar.marker === undefined ? 'part' : 'threshold'}
      label={bar.caption}
    />
  ) : null
}

type Trend = NonNullable<ReturnType<typeof metricTrend>>

function Sparkline({
  trend,
  history,
  name,
  metricId,
}: {
  trend: Trend
  history: MetricHistory
  name: string | undefined
  metricId: string | undefined
}) {
  const { samples, current, minimum, maximum, delta, small, hasGaps } = trend
  const last = samples.length - 1
  const { timeZone, onSelect } = history
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone,
  })
  const { slider, index: active, cursor } = useTrendCursor(trend, onSelect)
  const focus = samples[active]
  const firstPoint = samples[0]
  const lastPoint = samples[last]
  if (!focus || !firstPoint || !lastPoint) return null
  const previous = samples[current - 1]
  const point = focus.point
  const reading = point && visualReading(point.value, metricId)
  const precise = point && preciseReading(point.value, metricId)
  const hint = [
    new Intl.DateTimeFormat('ru-RU', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(focus.time),
    reading?.label ?? 'Нет точки',
    precise &&
      precise.replaceAll(/\s/gu, '') !==
        reading?.label.replaceAll(/\s/gu, '') &&
      precise,
    point?.value.state === 'PROVISIONAL' && 'Частичные данные',
    point?.value.low_sample && 'Малая выборка',
    reading?.reason ?? reading?.warning,
  ]
    .filter(Boolean)
    .join(' · ')
  const y = (n: number) =>
    (100 * (43 - (38 * (n - minimum)) / (maximum - minimum || 1))) / 48
  return (
    <div className="cp-metric-trend">
      <div
        className="cp-metric-trend__plot"
        {...slider}
        aria-label={'Динамика' + (name ? ' · ' + name : '')}
        aria-valuetext={hint}
      >
        <TrendLine
          samples={samples}
          y={y}
          index={current}
          cursor={cursor}
          compact
        />
        {cursor !== undefined && (
          <span aria-hidden="true" className="cp-metric-trend__hint">
            {hint}
          </span>
        )}
      </div>
      <div className="cp-metric-trend__caption">
        <span>{format.format(firstPoint.time)}</span>
        {delta && previous && (
          <strong
            title={
              small ? 'Предыдущая точка с малой выборкой' : 'К предыдущему шагу'
            }
          >
            {delta}
            {small && ' *'} <span>к {format.format(previous.time)}</span>
          </strong>
        )}
        {!delta && hasGaps && <span>Есть разрывы</span>}
        <span>{format.format(lastPoint.time)}</span>
      </div>
    </div>
  )
}
