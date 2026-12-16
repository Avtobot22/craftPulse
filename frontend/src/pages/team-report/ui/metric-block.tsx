import { useVisualMode } from '@/shared/lib/visual-mode'
import { EmptyState, SectionTitle } from '@/shared/ui'
import { Button, Card } from '@gravity-ui/uikit'
import { useId } from 'react'
import type { ReactNode } from 'react'
import {
  MetricContext,
  MetricPointCard,
  MetricValue,
  boundedFlowCount,
  formatValue,
  workDuration,
  metricReason,
} from '@/entities/metric'
import { SeriesChart } from '@/shared/ui/series-chart'
import type { ChartPointSelection } from '@/shared/ui/series-chart'
import type { MetricScale } from '@/entities/metric'
import type { ReportSeries } from '@/shared/api'
import {
  formatTime,
  latestPoint,
  seriesHeading,
  seriesKey,
  seriesTitle,
} from '../model/metrics'
import type { ReportBlockProps } from '../model/metrics'

const pointStates = {
  ASSESSED: 'Оценено',
  PROVISIONAL: 'Частичные данные',
  BOUNDED: 'Известна граница',
  NOT_EVALUATED: 'Не проверено',
  UNKNOWN: 'Неизвестно',
  NOT_APPLICABLE: 'Неприменимо',
}

function plotValue(value: ReportSeries['points'][number]['value']) {
  if (value.state !== 'ASSESSED' && value.state !== 'PROVISIONAL') return null
  if (['ratio', 'percent', '%'].includes(value.unit) && !value.denominator)
    return null
  return value.value
}

export function FlowChart({
  block,
  title,
  summary,
  metricIds,
  chartId,
}: {
  block: ReportBlockProps
  title: string
  summary: string
  metricIds: readonly string[]
  chartId: string
}) {
  const series = block.report.metrics.filter(({ metric_id }) =>
    metricIds.includes(metric_id),
  )
  if (!series.length)
    return <EmptyState title={`Нет рядов для графика «${title}».`} />
  const points = series.flatMap((item) => item.points)
  const duration = points.some(({ value }) => value.unit === 'seconds')
  const peak = duration
    ? points.reduce((max, { value }) => Math.max(max, plotValue(value) ?? 0), 0)
    : 0
  const divisor = peak >= 3600 ? 3600 : peak >= 60 ? 60 : 1
  const unit = duration
    ? divisor === 3600
      ? 'ч'
      : divisor === 60
        ? 'мин'
        : 'с'
    : 'шт.'
  const hasBounds = series.some(({ metric_id, points }) =>
    points.some(({ value }) => boundedFlowCount(metric_id, value)),
  )
  const entries = new Map(series.map((item) => [seriesKey(item), item]))
  const pointId = ({ series_id, point_start }: ChartPointSelection) =>
    `chart-${chartId}-${encodeURIComponent(series_id)}-${point_start}`
  return (
    <Card className="cp-surface cp-team-report__panel" view="outlined">
      <SeriesChart
        title={title}
        summary={
          hasBounds
            ? summary +
              ' Для неполных данных линия показывает подтверждённое количество. Границы указаны в подсказках и таблице.'
            : summary
        }
        unit={unit}
        timeZone={block.metadata?.timeZone ?? 'UTC'}
        series={[...entries].map(([id, item]) => ({
          id,
          metric_id: item.metric_id,
          name: seriesTitle(item, block.groupBy),
          points: item.points.map(({ point_start, value }) => {
            const measured = plotValue(value)
            const blockedShare = item.metric_id === 'T13' && measured !== null
            const count = boundedFlowCount(item.metric_id, value)
            const lower =
              count &&
              (value.bound?.kind === 'lower' ||
                (value.numerator != null && value.numerator === count.amount))
            const numeric = blockedShare ? value.numerator : measured
            const display =
              count?.label ??
              (duration && numeric !== null ? workDuration(numeric) : undefined)
            return {
              point_start,
              value: lower
                ? count.amount
                : numeric === null
                  ? null
                  : numeric / divisor,
              ...(display !== undefined ? { display } : {}),
              detail: [
                pointStates[value.state],
                blockedShare &&
                  `Доля в WIP: ${formatValue(measured, value.unit)}`,
                !count && value.state === 'BOUNDED' && value.bound
                  ? `${value.bound.kind === 'lower' ? 'Не менее' : 'Не более'} ${formatValue(value.bound.value, value.unit, value.bound.kind)}`
                  : '',
                value.n === null ? '' : `n = ${String(value.n)}`,
                metricReason(value.reason_code),
              ]
                .filter(Boolean)
                .join(', '),
            }
          }),
        }))}
        pointId={pointId}
        {...(block.focus?.chartSeries
          ? { restoredSeriesId: block.focus.chartSeries }
          : {})}
        onPointSelect={(point) => {
          const item = entries.get(point.series_id)
          if (item)
            block.selectPoint(
              item,
              point.point_start,
              pointId(point),
              point.series_id,
            )
        }}
      />
    </Card>
  )
}

export function MetricCard({
  block,
  series,
  selected,
  point = selected
    ? series.points.find((p) => p.point_start === selected)
    : latestPoint(series),
  grouped,
  scale,
  domain,
  onSelect,
  children,
  periodControl,
  highlightTitle,
}: {
  block: ReportBlockProps
  series: ReportSeries
  grouped?: boolean
  selected?: string
  domain?: string[]
  scale?: MetricScale | undefined
  onSelect?: (start: string) => void
  point?: ReportSeries['points'][number]
  children?: ReactNode
  periodControl?: ReactNode
  highlightTitle?: string
}) {
  const visual = useVisualMode()
  const titleId = useId()
  const id = highlightTitle
    ? 'report-highlight-' + series.metric_id
    : `metric-${encodeURIComponent(seriesKey(series))}-${point?.point_start ?? ''}`
  const instant = point && (
    <time dateTime={point.point_start}>
      {formatTime(point.point_start, block.metadata?.timeZone ?? 'UTC')}
    </time>
  )
  const select = () => {
    if (point) block.selectPoint(series, point.point_start, id)
  }

  if (visual) {
    return (
      <MetricPointCard
        {...(highlightTitle
          ? { title: highlightTitle }
          : seriesHeading(series, block.groupBy))}
        metricId={series.metric_id}
        value={point?.value}
        heading={grouped ? 'h4' : 'h3'}
        grouped={!!grouped}
        scale={scale}
        history={{
          points: series.points,
          selected: selected ?? point?.point_start ?? '',
          step: block.report.step,
          timeZone: block.metadata?.timeZone ?? 'UTC',
          ...(domain ? { domain } : {}),
          ...(onSelect ? { onSelect } : {}),
        }}
        action={{ id, onSelect: select }}
        period={
          selected
            ? null
            : (periodControl ??
              (highlightTitle ? instant : <span>Начало шага · {instant}</span>))
        }
      >
        {children}
      </MetricPointCard>
    )
  }

  const title = highlightTitle ?? seriesTitle(series, block.groupBy)
  const reading = point && (
    <MetricValue
      metricId={series.metric_id}
      value={point.value}
      sampleLabel={highlightTitle ? 'n' : 'Объектов в выборке'}
      renderValue={(display) => (
        <Button
          view="flat"
          size="xl"
          type="button"
          className="cp-team-report__point-link"
          id={id}
          aria-label={`${title}: ${display}`}
          onClick={select}
        >
          {display}
        </Button>
      )}
    />
  )
  if (highlightTitle) {
    return (
      <Card view="outlined" className="cp-surface cp-team-report__highlight">
        <SectionTitle as="h3">{title}</SectionTitle>
        {instant}
        {reading}
      </Card>
    )
  }
  return (
    <Card
      className="cp-surface cp-team-report__panel cp-team-report__metric"
      view="outlined"
      aria-labelledby={titleId}
    >
      <SectionTitle as="h3" id={titleId}>
        {title}
      </SectionTitle>
      {point ? (
        <>
          {periodControl ?? (
            <div className="cp-team-report__instant">
              <span>Начало шага</span>
              {instant}
            </div>
          )}
          {reading}
          <MetricContext metric={series.metric_id} value={point.value} />
        </>
      ) : (
        <EmptyState reason="filters" title="Нет точек за этот период." />
      )}
      {children}
    </Card>
  )
}
