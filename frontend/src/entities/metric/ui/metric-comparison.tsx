import { useState } from 'react'
import { formatValue } from '../model/reading'
import {
  metricTrend,
  preciseReading,
  visualReading,
} from '../model/visualization'
import type { MetricHistory } from '../model/visualization'
import { workDuration } from '../model/work-duration'
import './metric-comparison.css'

export interface ComparisonRow {
  name: string
  points: MetricHistory['points']
  metricId?: string
}
interface Props {
  rows: ComparisonRow[]
  title: string
  timeline: Omit<MetricHistory, 'points'>
}

const patterns = ['', '7 4', '2 4', '10 4 2 4']
const dateFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone })

export function MetricComparison({ rows, timeline, title }: Props) {
  const [cursor, setCursor] = useState<number>()
  const unit = rows[0]?.points[0]?.value.unit
  if (
    !unit ||
    rows.length > patterns.length ||
    rows.some((row) => row.points.some((p) => p.value.unit !== unit))
  )
    return null
  const domain = Array.from(
    new Set([
      ...(timeline.domain ?? []),
      ...rows.flatMap((r) => r.points.map((p) => p.point_start)),
    ]),
  )
  const lines = rows.flatMap((row) => {
    const trend = metricTrend({ ...timeline, domain, points: row.points }, unit)
    return trend ? [{ ...row, ...trend }] : []
  })
  const axis = lines[0]
  if (!axis) return null
  const min = lines.reduce((m, l) => Math.min(m, l.minimum), 0)
  const max = lines.reduce((m, l) => Math.max(m, l.maximum), 0)
  const y = (n: number) => (max === min ? 100 : (100 * (max - n)) / (max - min))
  const index =
    cursor !== undefined && axis.samples[cursor]
      ? cursor
      : Math.max(axis.current, 0)
  const focus = axis.samples[index]
  if (!focus) return null
  const date = dateFormat(timeline.timeZone)
  const label = (n: number) =>
    unit === 'seconds' ? workDuration(n) : formatValue(n, unit)
  const ticks =
    max === min
      ? [max]
      : unit === 'count' && (max - min) % 2
        ? [max, min]
        : [max, (max + min) / 2, min]
  function nearest(x: number, element: HTMLElement) {
    const bounds = element.getBoundingClientRect()
    const pos = (x - bounds.left) / bounds.width
    let best = 0
    let distance = Infinity
    axis?.samples.forEach((s, i) => {
      if (Math.abs(s.x - pos) < distance) {
        best = i
        distance = Math.abs(s.x - pos)
      }
    })
    return best
  }
  function select(i: number) {
    const start = axis?.samples[i]?.start
    setCursor(i)
    if (start) timeline.onSelect?.(start)
  }
  const descriptions = lines.map((line) => {
    const point = line.samples[index]?.point
    if (!point) return 'Нет точки'
    const { value } = point
    const reading = visualReading(value, line.metricId)
    return [
      reading.label,
      value.low_sample && 'Малая выборка',
      reading.partial && 'Неполные данные',
    ]
      .filter(Boolean)
      .join(' · ')
  })
  return (
    <section className="cp-metric-comparison" aria-label={title}>
      <h3>{title}</h3>
      <div className="cp-metric-comparison__legend">
        <strong>{date.format(focus.time)}</strong>
        {lines.map(({ name }, i) => (
          <span key={name} data-line={i}>
            <i />
            {name} <b>{descriptions[i]}</b>
          </span>
        ))}
      </div>
      <div
        className="cp-metric-comparison__plot"
        role="slider"
        aria-label={title}
        tabIndex={0}
        aria-valuenow={index}
        aria-valuemin={0}
        aria-valuemax={axis.samples.length - 1}
        aria-valuetext={[
          date.format(focus.time),
          ...lines.map((l, i) => l.name + ' ' + (descriptions[i] ?? '')),
        ].join(', ')}
        onPointerMove={(e) => {
          setCursor(nearest(e.clientX, e.currentTarget))
        }}
        onClick={(e) => {
          select(nearest(e.clientX, e.currentTarget))
        }}
        onPointerLeave={() => {
          setCursor(undefined)
        }}
        onBlur={() => {
          setCursor(undefined)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setCursor(undefined)
            return
          }
          const last = axis.samples.length - 1
          const destination = {
            ArrowLeft: index - 1,
            ArrowRight: index + 1,
            ArrowDown: index - 1,
            ArrowUp: index + 1,
            Home: 0,
            End: last,
            Enter: index,
          }[e.key]
          if (destination !== undefined) {
            e.preventDefault()
            select(Math.max(0, Math.min(last, destination)))
          }
        }}
      >
        {ticks.map((n) => (
          <div
            key={n}
            className="cp-metric-comparison__tick"
            style={{ top: String(y(n)) + '%' }}
          >
            <span>{label(n)}</span>
          </div>
        ))}
        <div
          className="cp-metric-comparison__cursor"
          style={{ left: String(focus.x * 100) + '%' }}
        />
        {axis.samples.map(({ x, time }, i) =>
          i === 0 ||
          i === axis.samples.length - 1 ||
          (x >= 0.25 &&
            x <= 0.75 &&
            i === Math.floor(axis.samples.length / 2)) ? (
            <span
              key={time}
              className="cp-metric-comparison__date"
              style={{ left: String(x * 100) + '%' }}
            >
              {date.format(time)}
            </span>
          ) : null,
        )}
        {lines.map(({ name, samples }, i) => (
          <div key={name} data-line={i}>
            <svg
              aria-hidden="true"
              width="100%"
              height="100%"
              viewBox="0 0 1000 100"
              preserveAspectRatio="none"
            >
              <path
                fill="none"
                stroke="currentColor"
                strokeLinejoin="round"
                strokeWidth="2.5"
                strokeDasharray={patterns[i]}
                vectorEffect="non-scaling-stroke"
                d={samples
                  .map(({ x, n, adjacent }, j) =>
                    n === null
                      ? ''
                      : (adjacent && samples[j - 1]?.n != null ? 'L' : 'M') +
                        String(x * 1000) +
                        ' ' +
                        String(y(n)),
                  )
                  .join(' ')}
              />
            </svg>
            {samples.map(({ n, x, point, adjacent, time }, j) => {
              if (
                n === null ||
                (samples.length > 32 &&
                  j !== index &&
                  adjacent &&
                  samples[j - 1]?.n != null &&
                  samples[j + 1]?.adjacent &&
                  samples[j + 1]?.n != null &&
                  !point?.value.low_sample)
              )
                return null
              return (
                <span
                  key={time}
                  className="cp-metric-comparison__point"
                  data-active={j === index}
                  data-small={point?.value.low_sample}
                  style={{
                    left: String(x * 100) + '%',
                    top: String(y(n)) + '%',
                  }}
                />
              )
            })}
          </div>
        ))}
      </div>
      {(lines.some((l) => l.hasGaps) ||
        lines.some((l) =>
          l.samples.some((s) => s.point?.value.low_sample),
        )) && (
        <div className="cp-metric-comparison__foot">
          {lines.some((l) => l.hasGaps) && (
            <span>Разрыв линии — нет сопоставимой оценки.</span>
          )}
          {lines.some((l) =>
            l.samples.some((s) => s.point?.value.low_sample),
          ) && <span>Пустой круг — малая выборка.</span>}
        </div>
      )}
    </section>
  )
}

export function MetricPeriodTable(props: Props) {
  const [open, setOpen] = useState(false)
  if (!props.rows.some((row) => row.points.length)) return null
  return (
    <details
      className="cp-metric-periods"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
      }}
    >
      <summary>{props.title}</summary>
      {open && <PeriodValues {...props} />}
    </details>
  )
}

function PeriodValues({ rows, timeline, title }: Props) {
  const starts = [
    ...new Set(rows.flatMap((r) => r.points.map((p) => p.point_start))),
  ].sort((a, b) => Date.parse(b) - Date.parse(a))
  const date = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeZone: timeline.timeZone,
  })
  const data = rows.map(
    (r) => new Map(r.points.map((p) => [p.point_start, p.value])),
  )
  if (!starts.length) return null
  return (
    <div tabIndex={0} role="region" aria-label={title}>
      <table>
        <thead>
          <tr>
            <th scope="col">Начало шага</th>
            {rows.map((row, i) => (
              <th key={i} scope="col">
                {row.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {starts.map((start) => (
            <tr key={start} data-current={start === timeline.selected}>
              <th scope="row">
                {timeline.onSelect ? (
                  <button
                    type="button"
                    onClick={() => timeline.onSelect?.(start)}
                  >
                    {date.format(new Date(start))}
                  </button>
                ) : (
                  date.format(new Date(start))
                )}
              </th>
              {rows.map(({ metricId }, i) => {
                const value = data[i]?.get(start)
                if (!value) return <td key={i}>Нет точки</td>
                const reading = visualReading(value, metricId)
                return (
                  <td key={i}>
                    {preciseReading(value, metricId)}
                    <small>
                      {[
                        value.n !== null && 'В выборке ' + String(value.n),
                        value.low_sample && 'Малая выборка',
                        reading.partial && 'Неполные данные',
                        reading.reason ?? reading.warning,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
