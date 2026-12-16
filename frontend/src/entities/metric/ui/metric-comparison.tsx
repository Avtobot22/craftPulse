import { useState } from 'react'
import { formatValue } from '../model/reading'
import {
  metricTrend,
  preciseReading,
  visualReading,
} from '../model/visualization'
import type { MetricHistory } from '../model/visualization'
import { workDuration } from '../model/work-duration'
import { DataTable, SectionTitle } from '@/shared/ui'
import { TrendLine, useTrendCursor } from './trend-line'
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

function buildLines(rows: ComparisonRow[], timeline: Props['timeline']) {
  const unit = rows[0]?.points[0]?.value.unit
  if (
    !unit ||
    rows.length > patterns.length ||
    rows.some((row) => row.points.some((p) => p.value.unit !== unit))
  )
    return []
  const domain = Array.from(
    new Set([
      ...(timeline.domain ?? []),
      ...rows.flatMap((r) => r.points.map((p) => p.point_start)),
    ]),
  )
  return rows.flatMap((row) => {
    const trend = metricTrend({ ...timeline, domain, points: row.points }, unit)
    return trend ? [{ ...row, ...trend }] : []
  })
}

export function MetricComparison({ rows, timeline, title }: Props) {
  const lines = buildLines(rows, timeline)
  const axis = lines[0]
  const { index, slider } = useTrendCursor(axis, timeline.onSelect)
  if (!axis) return null
  const unit = axis.points[0]?.value.unit
  if (!unit) return null

  const min = lines.reduce((m, l) => Math.min(m, l.minimum), 0)
  const max = lines.reduce((m, l) => Math.max(m, l.maximum), 0)
  const y = (n: number) => (max === min ? 100 : (100 * (max - n)) / (max - min))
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
  const gaps = lines.some((l) => l.hasGaps)
  const small = lines.some((l) =>
    l.samples.some((s) => s.point?.value.low_sample),
  )
  return (
    <section className="cp-metric-comparison" aria-label={title}>
      <SectionTitle as="h3">{title}</SectionTitle>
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
        {...slider}
        aria-label={title}
        aria-valuetext={[
          date.format(focus.time),
          ...lines.map((l, i) => l.name + ' ' + (descriptions[i] ?? '')),
        ].join(', ')}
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
            <TrendLine
              samples={samples}
              y={y}
              index={index}
              dash={patterns[i]}
            />
          </div>
        ))}
      </div>
      {(gaps || small) && (
        <div className="cp-metric-comparison__foot">
          {gaps && <span>Разрыв линии — нет сопоставимой оценки.</span>}
          {small && <span>Пустой круг — малая выборка.</span>}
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
    <DataTable label={title} bounded>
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
    </DataTable>
  )
}
