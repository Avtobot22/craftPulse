import { SectionTitle, SectionHeader } from '@/shared/ui'
import { MetricCard } from './metric-block'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { latestPoint, formatTime } from '../model/metrics'
import type { ReportBlockProps } from '../model/metrics'

const highlights = [
  ['T12', 'В работе'],
  ['T04', 'Начали работу'],
  ['T05', 'Впервые завершили'],
] as const

export function ReportHighlights({ block }: { block: ReportBlockProps }) {
  const visual = useVisualMode()
  const values = highlights.flatMap(([metricId, title]) => {
    const series = block.report.metrics.find(
      ({ metric_id, group, estimator }) =>
        metric_id === metricId && !group && !estimator,
    )
    const point = series && latestPoint(series)
    return series && point ? [{ series, title, point }] : []
  })
  if (!values.length) return null
  const common =
    visual && new Set(values.map((v) => v.point.point_start)).size === 1
      ? values[0]?.point.point_start
      : undefined
  const date = common && (
    <time dateTime={common}>
      {formatTime(common, block.metadata?.timeZone ?? 'UTC')}
    </time>
  )
  return (
    <section
      className={visual ? 'cp-metric-dashboard' : 'cp-team-report__block'}
      aria-labelledby="team-report-highlights"
    >
      {visual ? (
        <>
          <SectionTitle id="team-report-highlights">
            Последние точки периода
          </SectionTitle>
          {date}
        </>
      ) : (
        <SectionHeader
          titleId="team-report-highlights"
          title="Последние точки периода"
          actions={date}
        />
      )}
      <div className={visual ? 'cp-metric-kpis' : 'cp-team-report__cards'}>
        {values.map(({ series, title, point }) => (
          <MetricCard
            key={series.metric_id}
            block={block}
            series={series}
            point={point}
            {...(common ? { selected: common } : {})}
            highlightTitle={title}
          />
        ))}
      </div>
    </section>
  )
}
