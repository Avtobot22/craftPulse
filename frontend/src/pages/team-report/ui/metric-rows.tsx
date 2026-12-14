import { comparisonScale } from '@/entities/metric'
import type { ReportSeries } from '@/shared/api'
import { useVisualMode } from '@/shared/lib/visual-mode'
import type { ReportBlockProps } from '../model/metrics'
import { latestPoint, seriesHeading, seriesKey } from '../model/metrics'
import { MetricCard } from './metric-block'

export function MetricRows({
  block,
  series,
  selection,
}: {
  block: ReportBlockProps
  series: ReportSeries[]
  selection?: {
    step: string | undefined
    steps: string[]
    onSelect: (step: string) => void
  }
}) {
  const visual = useVisualMode()
  if (!visual)
    return (
      <div className="cp-team-report__cards">
        {series.map((item) => {
          const point = selection
            ? item.points.find((p) => p.point_start === selection.step)
            : latestPoint(item)
          if (selection && !point) return null
          return (
            <MetricCard
              key={seriesKey(item)}
              block={block}
              series={item}
              {...(point ? { point } : {})}
            />
          )
        })}
      </div>
    )
  if (!series.length) return null
  const groups = new Map<string, ReportSeries[]>()
  for (const item of series) {
    const key = item.metric_id
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key, group)
  }
  return (
    <div className="cp-metric-panel">
      {[...groups].map(([key, rows]) => {
        const first = rows[0]
        if (!first) return null
        const grouped = rows.every(
          (item) => seriesHeading(item, block.groupBy).detail,
        )
        const starts = rows.map(
          (row) => selection?.step ?? latestPoint(row)?.point_start,
        )
        const same = new Set(starts).size === 1 ? starts[0] : undefined
        const scale = same
          ? comparisonScale(
              rows.flatMap((row) =>
                row.points
                  .filter((p) => p.point_start === same)
                  .map((p) => p.value),
              ),
            )
          : undefined
        return (
          <div className="cp-metric-group" key={key}>
            {grouped && <h3>{seriesHeading(first, block.groupBy).title}</h3>}
            {rows.map((item) => (
              <MetricCard
                key={seriesKey(item)}
                block={block}
                series={item}
                grouped={grouped}
                scale={scale}
                {...(selection?.step
                  ? {
                      selected: selection.step,
                      domain: selection.steps,
                      onSelect: selection.onSelect,
                    }
                  : {})}
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}
