import { useState } from 'react'
import type { HTMLAttributes, PointerEvent, MouseEvent } from 'react'
import type { MetricHistory, metricTrend } from '../model/visualization'
import './trend-line.css'

type Trend = NonNullable<ReturnType<typeof metricTrend>>

export function useTrendCursor(
  axis: Trend | undefined,
  onSelect: MetricHistory['onSelect'],
) {
  const [cursor, setCursor] = useState<number>()
  const samples = axis?.samples ?? []
  const last = samples.length - 1
  const index =
    cursor !== undefined && samples[cursor]
      ? cursor
      : Math.max(axis?.current ?? 0, 0)
  function nearest(
    event: PointerEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>,
  ) {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - left) / width
    let distance = Infinity
    let best = 0
    samples.forEach((s, i) => {
      const d = Math.abs(s.x - x)
      if (d < distance) {
        best = i
        distance = d
      }
    })
    return best
  }
  function select(i: number) {
    setCursor(i)
    const start = samples[i]?.start
    if (start) onSelect?.(start)
  }
  function reset() {
    setCursor(undefined)
  }
  const slider = {
    role: 'slider',
    tabIndex: 0,
    'aria-valuenow': index,
    'aria-valuemin': 0,
    'aria-valuemax': last,
    onPointerMove(event) {
      setCursor(nearest(event))
    },
    onPointerLeave: reset,
    onBlur: reset,
    onFocus() {
      setCursor(index)
    },
    onClick(event) {
      select(nearest(event))
    },
    onKeyDown(event) {
      if (event.key === 'Escape') {
        reset()
        return
      }
      const target = {
        ArrowLeft: index - 1,
        ArrowDown: index - 1,
        ArrowRight: index + 1,
        ArrowUp: index + 1,
        Home: 0,
        End: last,
        Enter: index,
      }[event.key]
      if (target !== undefined) {
        event.preventDefault()
        select(Math.min(last, Math.max(0, target)))
      }
    },
  } satisfies HTMLAttributes<HTMLDivElement>
  return { slider, index, cursor }
}

export function TrendLine({
  samples,
  y,
  index,
  dash,
  compact = false,
  cursor,
}: {
  samples: Trend['samples']
  y: (n: number) => number
  index: number
  dash?: string | undefined
  compact?: boolean
  cursor?: number | undefined
}) {
  const connected = (i: number) =>
    samples[i]?.adjacent && samples[i - 1]?.n != null && samples[i].n != null
  const path = samples
    .map(({ n, x }, i) =>
      n === null
        ? ''
        : (connected(i) ? 'L' : 'M') + String(x * 1000) + ' ' + String(y(n)),
    )
    .join(' ')
  return (
    <>
      <svg
        aria-hidden="true"
        width="100%"
        height="100%"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
      >
        {compact && (
          <path
            className="cp-metric-trend__axis"
            d={'M0 ' + String(y(0)) + 'h1000'}
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={compact ? 2 : 2.5}
          strokeDasharray={dash}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {samples.map(({ x, n, point, time }, i) => {
        const selected = i === index || i === cursor
        const small = point?.value.low_sample
        if (n === null && !compact) return null
        if (
          !selected &&
          !small &&
          samples.length > (compact ? 24 : 32) &&
          connected(i) &&
          connected(i + 1)
        )
          return null
        return (
          <span
            aria-hidden="true"
            key={time}
            className="cp-metric-trend__dot"
            data-selected={selected}
            data-kind={n === null ? 'missing' : small ? 'small' : 'exact'}
            style={{
              left: String(x * 100) + '%',
              top: n === null ? '50%' : String(y(n)) + '%',
            }}
          />
        )
      })}
    </>
  )
}
