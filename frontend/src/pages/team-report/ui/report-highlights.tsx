import { MetricCard } from './metric-block'
import { latestPoint } from '../model/metrics'
import type { ReportBlockProps } from '../model/metrics'

const highlights = [
  ['T12', 'В работе'],
  ['T04', 'Начали работу'],
  ['T05', 'Впервые завершили'],
] as const

export function ReportHighlights({ block }: { block: ReportBlockProps }) {
  const values = highlights.flatMap(([metricId, title]) => {
    const series = block.report.metrics.find(
      ({ metric_id, group, estimator }) =>
        metric_id === metricId && !group && !estimator,
    )
    const point = series && latestPoint(series)
    return series && point ? [{ series, title, point }] : []
  })
  if (!values.length) return null
  return (
    <section
      className="cp-team-report__block"
      aria-labelledby="team-report-highlights"
    >
      <h2 id="team-report-highlights">Последние точки периода</h2>
      <div className="cp-team-report__cards">
        {values.map(({ series, title, point }) => (
          <MetricCard
            key={series.metric_id}
            block={block}
            series={series}
            point={point}
            highlightTitle={title}
          />
        ))}
      </div>
    </section>
  )
}
