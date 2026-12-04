import { useState } from 'react'
import type { ReportSeries } from '@/shared/api'
import type { ReportBlockProps } from '../model/metrics'
import { isOwnershipCoverage, seriesKey } from '../model/metrics'
import { StepSelect } from './detail-point'
import { MetricCard } from './metric-block'

const tasks = new Set(['T16', 'T17', 'T24', 'T34', 'T36', 'A25'])
const reviews = new Set(['A08', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16'])

export function WorkflowEvidenceBlock({
  block,
  review = false,
}: {
  block: ReportBlockProps
  review?: boolean
}) {
  const metrics = review ? reviews : tasks
  const series = block.report.metrics.filter(({ metric_id }) =>
    metrics.has(metric_id),
  )
  const [selected, setSelected] = useState(() =>
    series.some((item) => seriesKey(item) === block.focus?.seriesId)
      ? block.focus?.pointStart
      : undefined,
  )
  if (!series.length) return null

  const timeZone = block.metadata?.timeZone ?? 'UTC'
  const steps = [
    ...new Set(
      series.flatMap(({ points }) =>
        points.map(({ point_start }) => point_start),
      ),
    ),
  ].sort((a, b) => Date.parse(b) - Date.parse(a))
  const step = selected && steps.includes(selected) ? selected : steps[0]
  const title = review
    ? 'Как проходит ревью'
    : 'Состояния, приёмка и передачи задач'

  return (
    <section className="cp-team-report__block" aria-label={title}>
      <h2>{title}</h2>
      {step && (
        <StepSelect
          steps={steps}
          step={step}
          label={review ? 'Период ревью' : 'Период работы над задачами'}
          timeZone={timeZone}
          onChange={setSelected}
        />
      )}
      <PointCards
        block={block}
        series={series.filter((item) => !isOwnershipCoverage(item))}
        step={step}
      />
      {series.some(isOwnershipCoverage) && (
        <section>
          <h3>Покрытие ревью по зонам за период</h3>
          <p>
            Учитываются открытые и закрытые MR. Сравнение с формальными
            владельцами доступно при подтверждённых аккаунтах.
          </p>
          <PointCards
            block={block}
            series={series.filter(isOwnershipCoverage)}
            step={step}
          />
        </section>
      )}
    </section>
  )
}

function PointCards({
  block,
  series,
  step,
}: {
  block: ReportBlockProps
  series: ReportSeries[]
  step: string | undefined
}) {
  return (
    <div className="cp-team-report__cards">
      {series.map((item) => {
        const point = item.points.find(
          ({ point_start }) => point_start === step,
        )
        return point ? (
          <MetricCard
            key={seriesKey(item)}
            block={block}
            series={item}
            point={point}
          />
        ) : null
      })}
    </div>
  )
}
