import { Button, Card } from '@gravity-ui/uikit'
import { MetricValue } from '@/entities/metric'
import { formatTime, latestPoint } from '../model/metrics'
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
        {values.map(({ series, title, point }) => {
          const id = 'report-highlight-' + series.metric_id
          return (
            <Card
              key={id}
              view="outlined"
              className="cp-surface cp-team-report__highlight"
            >
              <h3>{title}</h3>
              <time dateTime={point.point_start}>
                {formatTime(
                  point.point_start,
                  block.metadata?.timeZone ?? 'UTC',
                )}
              </time>
              <MetricValue
                metricId={series.metric_id}
                value={point.value}
                renderValue={(display) => (
                  <Button
                    view="flat"
                    size="xl"
                    type="button"
                    className="cp-team-report__point-link"
                    id={id}
                    aria-label={title + ': ' + display}
                    onClick={() => {
                      block.selectPoint(series, point.point_start, id)
                    }}
                  >
                    {display}
                  </Button>
                )}
              />
            </Card>
          )
        })}
      </div>
    </section>
  )
}
