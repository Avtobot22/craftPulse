import { useVisualMode } from '@/shared/lib/visual-mode'
import { ChevronDown, ChevronUp } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import type { ApiClient } from '@/shared/api'
import {
  SingleSelect,
  ErrorState,
  LoadingState,
  EmptyState,
  SectionDivider,
} from '@/shared/ui'
import { loadOutcomeReasons } from '../api/report-api'
import type { ReportSeries } from '@/shared/api'
import type { OutcomeFilters } from '../api/report-api'
import {
  formatTime,
  latestPoint,
  outcomeReasons,
  seriesKey,
} from '../model/metrics'
import type { ReportBlockProps } from '../model/metrics'
import { FlowChart, MetricCard } from './metric-block'

function OutcomeReasons({
  api,
  revision,
  point,
  filters,
  expectedCount,
  detailsCacheKey,
}: {
  api: ApiClient
  revision: string
  point: string
  filters: OutcomeFilters
  expectedCount: number
  detailsCacheKey: string | undefined
}) {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const reasons = useQuery({
    queryKey: [
      'team-report',
      'outcome-reasons',
      revision,
      point,
      filters,
      detailsCacheKey,
    ],
    queryFn: ({ signal }) =>
      loadOutcomeReasons(api, revision, point, filters, signal),
    enabled: open,
  })
  const knownCount = reasons.data?.reduce(
    (total, [, count]) => total + count,
    0,
  )
  return (
    <>
      <Button
        size="xl"
        view="outlined"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => {
          setOpen(!open)
        }}
      >
        <Icon data={open ? ChevronUp : ChevronDown} />
        {open ? 'Скрыть причины' : 'Показать причины'}
      </Button>
      <div id={contentId} hidden={!open}>
        {open &&
          (reasons.isError ? (
            <ErrorState
              reason="Не удалось прочитать причины закрытия"
              onRetry={() => void reasons.refetch()}
            />
          ) : reasons.isFetching || reasons.isPending ? (
            <LoadingState />
          ) : knownCount && knownCount <= expectedCount ? (
            <>
              <ul aria-label="Причины закрытия">
                {reasons.data.map(([code, count]) => (
                  <li key={code}>
                    {outcomeReasons[code]}: {count}
                  </li>
                ))}
              </ul>
              {knownCount < expectedCount && (
                <p>Причины доступны только для части закрытий.</p>
              )}
            </>
          ) : (
            <EmptyState title="Нет доступных причин закрытия." />
          ))}
      </div>
    </>
  )
}

function OutcomeCard({
  block,
  api,
  series,
}: {
  block: ReportBlockProps
  api: ApiClient
  series: ReportSeries
}) {
  const [selectedStart, setSelectedStart] = useState(() =>
    block.focus?.seriesId === seriesKey(series) ? block.focus.pointStart : '',
  )
  const point =
    series.points.find(({ point_start }) => point_start === selectedStart) ??
    latestPoint(series)
  const group = series.group
  const filters: OutcomeFilters = {
    projectIds: block.projectIds,
    taskType:
      group && block.groupBy === 'task_type'
        ? (group.task_type ?? null)
        : block.taskType,
    size:
      group && block.groupBy === 'size_label'
        ? (group.size_label ?? null)
        : block.size === 'unknown'
          ? null
          : block.size,
  }
  const timeZone = block.metadata?.timeZone ?? 'UTC'
  const outcomeCount = point?.value.value ?? point?.value.bound?.value ?? 0
  return (
    <MetricCard
      block={block}
      series={series}
      {...(point ? { point } : {})}
      onSelect={setSelectedStart}
      periodControl={
        point && series.points.length > 1 ? (
          <label className="cp-team-report__point-period">
            Начало шага
            <SingleSelect
              value={point.point_start}
              onValueChange={(value) => {
                setSelectedStart(value)
              }}
              options={series.points.map(({ point_start }) => ({
                value: point_start,
                content: formatTime(point_start, timeZone),
              }))}
            />
          </label>
        ) : undefined
      }
    >
      {point && outcomeCount > 0 && !series.estimator && (
        <OutcomeReasons
          api={api}
          detailsCacheKey={block.detailsCacheKey}
          revision={block.report.revision.id}
          point={point.point_start}
          filters={filters}
          expectedCount={outcomeCount}
        />
      )}
    </MetricCard>
  )
}

export function ThroughputBlock({
  block,
  api,
}: {
  block: ReportBlockProps
  api: ApiClient
}) {
  const visual = useVisualMode()
  const outcomes = block.report.metrics.filter(
    ({ metric_id }) => metric_id === 'T07',
  )
  return (
    <section
      className="cp-team-report__block"
      aria-labelledby="team-report-throughput"
    >
      <SectionDivider id="team-report-throughput">
        Вход и выход задач
      </SectionDivider>
      <FlowChart
        block={block}
        chartId="throughput"
        title="Начало и завершение работы"
        summary="Первое начало работы и первое принятое завершение за каждый шаг."
        metricIds={['T04', 'T05']}
      />
      {outcomes.length > 0 && (
        <>
          <div
            className={
              visual && outcomes.length > 1
                ? 'cp-metric-panel'
                : 'cp-team-report__cards'
            }
          >
            {outcomes.map((series) => (
              <OutcomeCard
                key={seriesKey(series)}
                block={block}
                api={api}
                series={series}
              />
            ))}
          </div>
          <FlowChart
            block={block}
            chartId="outcomes"
            title="Отмены и дубликаты по шагам"
            summary="Эти закрытия показаны отдельно от впервые завершённых задач."
            metricIds={['T07']}
          />
        </>
      )}
    </section>
  )
}
