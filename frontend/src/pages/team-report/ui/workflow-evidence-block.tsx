import { SectionTitle, SectionHeader } from '@/shared/ui'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { MetricComparison, MetricPeriodTable } from '@/entities/metric'
import { MetricCard } from './metric-block'
import { useState } from 'react'
import type { ReportBlockProps } from '../model/metrics'
import {
  isOwnershipCoverage,
  seriesKey,
  seriesHeading,
  seriesTitle,
} from '../model/metrics'
import { StepSelect } from './detail-point'
import { MetricRows } from './metric-rows'

const tasks = new Set(['T16', 'T17', 'T24', 'T34', 'T36', 'A25'])
const reviews = new Set(['A08', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16'])

export function WorkflowEvidenceBlock({
  block,
  review = false,
}: {
  block: ReportBlockProps
  review?: boolean
}) {
  const visual = useVisualMode()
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
  const selection = { step, steps, onSelect: setSelected }
  const title = review
    ? 'Как проходит ревью'
    : 'Состояния, приёмка и передачи задач'

  const ordinary = series.filter((item) => !isOwnershipCoverage(item))
  const featured = review ? ['A08', 'A11', 'A12'] : ['T16', 'T17']
  const candidates = featured.flatMap((id) =>
    ordinary.filter((item) => item.metric_id === id && !item.group),
  )
  const primary = visual && candidates.length <= 4 ? candidates : []
  const secondary = ordinary.filter((item) => !primary.includes(item))
  const timeline = {
    step: block.report.step,
    timeZone,
    selected: step ?? '',
    domain: steps,
    onSelect: setSelected,
  }
  const charts = review ? ['A13', 'A14'] : ['T16', 'T34']
  const selector = step && (
    <StepSelect
      steps={steps}
      step={step}
      label={review ? 'Период ревью' : 'Период работы над задачами'}
      timeZone={timeZone}
      onChange={setSelected}
    />
  )
  const heading = <SectionTitle>{title}</SectionTitle>
  return (
    <section
      className={visual ? 'cp-metric-dashboard' : 'cp-team-report__block'}
      aria-label={title}
    >
      {visual ? (
        <div className="cp-metric-dashboard__head">
          {heading}
          {selector}
        </div>
      ) : (
        <SectionHeader title={title} actions={selector} />
      )}
      {step && primary.length > 0 && (
        <div className="cp-metric-kpis">
          {primary.map((item) => (
            <MetricCard
              key={seriesKey(item)}
              series={item}
              block={block}
              selected={step}
              domain={steps}
              onSelect={setSelected}
              grouped
            />
          ))}
        </div>
      )}
      {visual && (
        <div className="cp-metric-duo">
          {charts.map((id) => {
            const items = ordinary.filter(
              (item) => item.metric_id === id && !item.group,
            )
            const first = items[0]
            if (!first || items.length < 2) return null
            return (
              <MetricComparison
                key={id}
                title={seriesHeading(first, block.groupBy).title}
                timeline={timeline}
                rows={items.map((item) => ({
                  name:
                    seriesHeading(item, block.groupBy).detail ??
                    seriesTitle(item, block.groupBy),
                  points: item.points,
                  metricId: id,
                }))}
              />
            )
          })}
        </div>
      )}
      <MetricRows block={block} series={secondary} selection={selection} />
      {visual && (
        <MetricPeriodTable
          title="Детализация и сравнение периодов"
          timeline={timeline}
          rows={ordinary.map((item) => ({
            name: seriesTitle(item, block.groupBy),
            metricId: item.metric_id,
            points: item.points,
          }))}
        />
      )}
      {series.some(isOwnershipCoverage) && (
        <section>
          <SectionHeader
            titleProps={{ as: 'h3' }}
            title="Покрытие ревью по зонам за период"
            description="Учитываются открытые и закрытые MR. Сравнение с формальными владельцами доступно при подтверждённых аккаунтах."
          />
          <MetricRows
            block={block}
            series={series.filter(isOwnershipCoverage)}
            selection={selection}
          />
        </section>
      )}
    </section>
  )
}
