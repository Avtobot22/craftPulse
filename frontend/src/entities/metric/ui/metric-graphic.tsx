import { useMemo, useState } from 'react'
import {
  barScale,
  metricTrend,
  preciseReading,
  visualReading,
} from '../model/visualization'
import type { MetricHistory, MetricScale } from '../model/visualization'
import type { Value } from '../model/reading'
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
  if (!bar) return null
  return (
    <div
      className="cp-metric-bar"
      role="img"
      aria-label={bar.caption}
      title={bar.caption}
    >
      <span style={{ width: String(bar.fraction * 100) + '%' }} />
      {bar.marker !== undefined && (
        <i style={{ left: String(bar.marker * 100) + '%' }} />
      )}
    </div>
  )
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
  const [cursor, setCursor] = useState<number>()
  const { samples, current, minimum, maximum, delta, small, hasGaps } = trend
  const last = samples.length - 1
  const { timeZone, onSelect } = history
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone,
  })
  const active =
    cursor !== undefined && samples[cursor] ? cursor : Math.max(current, 0)
  const focus = samples[active]
  const firstPoint = samples[0]
  const lastPoint = samples[last]
  if (!focus || !firstPoint || !lastPoint) return null
  function nearest(clientX: number, element: HTMLDivElement) {
    const rect = element.getBoundingClientRect()
    const position = (clientX - rect.left) / rect.width
    let best = 0
    let distance = Infinity
    samples.forEach(({ x }, i) => {
      if (Math.abs(x - position) < distance) {
        best = i
        distance = Math.abs(x - position)
      }
    })
    return best
  }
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
  const y = (n: number) => 43 - (38 * (n - minimum)) / (maximum - minimum || 1)
  const path = samples
    .map(({ n, x, adjacent }, i) => {
      if (n === null) return ''
      const draw = adjacent && samples[i - 1]?.n != null
      return (draw ? 'L' : 'M') + String(x * 300) + ' ' + String(y(n))
    })
    .join(' ')
  function choose(i: number) {
    setCursor(i)
    const start = samples[i]?.start
    if (start) onSelect?.(start)
  }

  return (
    <div className="cp-metric-trend">
      <div
        className="cp-metric-trend__plot"
        role="slider"
        tabIndex={0}
        aria-label={'Динамика' + (name ? ' · ' + name : '')}
        aria-valuenow={active}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuetext={hint}
        onPointerMove={(event) => {
          setCursor(nearest(event.clientX, event.currentTarget))
        }}
        onPointerLeave={() => {
          setCursor(undefined)
        }}
        onBlur={() => {
          setCursor(undefined)
        }}
        onFocus={() => {
          setCursor(active)
        }}
        onClick={(event) => {
          choose(nearest(event.clientX, event.currentTarget))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setCursor(undefined)
            return
          }
          const target = {
            ArrowLeft: active - 1,
            ArrowDown: active - 1,
            ArrowRight: active + 1,
            ArrowUp: active + 1,
            Home: 0,
            End: last,
            Enter: active,
          }[event.key]
          if (target !== undefined) {
            event.preventDefault()
            choose(Math.min(last, Math.max(0, target)))
          }
        }}
      >
        <svg
          aria-hidden="true"
          width="100%"
          height="48"
          viewBox="0 0 300 48"
          preserveAspectRatio="none"
        >
          <path
            className="cp-metric-trend__axis"
            d={'M0 ' + String(y(0)) + 'h300'}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {samples.map(({ x, n, point: sample, adjacent, time }, i) => {
          const selected = i === current
          const hover = cursor === i
          const gap = n === null
          const isolated =
            !adjacent ||
            samples[i - 1]?.n == null ||
            !samples[i + 1]?.adjacent ||
            samples[i + 1]?.n == null
          if (
            !selected &&
            !hover &&
            !isolated &&
            !sample?.value.low_sample &&
            samples.length > 24
          )
            return null
          return (
            <span
              aria-hidden="true"
              key={time}
              className="cp-metric-trend__dot"
              data-selected={selected || hover}
              data-kind={
                gap ? 'missing' : sample?.value.low_sample ? 'small' : 'exact'
              }
              style={{ left: String(x * 100) + '%', top: gap ? 24 : y(n) }}
            />
          )
        })}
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
