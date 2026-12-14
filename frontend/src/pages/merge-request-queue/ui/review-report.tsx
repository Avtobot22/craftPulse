import { useQuery } from '@tanstack/react-query'
import { ActivityTime } from '@/entities/activity'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { MetricPointCard, MetricValue } from '@/entities/metric'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, loadReport, RevisionNotPublished } from '@/shared/api'
import type { ApiClient, ReportQuery, TeamReport } from '@/shared/api'
import { EmptyState, ErrorState, LoadingState, StaleState } from '@/shared/ui'

const metrics = [
  ['wait_p50', 'Открытые MR без первого ответа · медиана ожидания'],
  ['wait_p85', 'Открытые MR без первого ответа · 85-й процентиль ожидания'],
  ['p50', 'Половина ответов получена за'],
  ['p85', '85 % ответов получены за'],
  ['merge_p50', 'После первого ревью до слияния · медиана'],
  ['merge_p85', 'После первого ревью до слияния · 85-й процентиль'],
  ['A05', 'Запросы в очереди ревью'],
  ['A10', 'Доля MR без ревьюера'],
] as const
type Metric = (typeof metrics)[number][0]
type Value = TeamReport['metrics'][number]['points'][number]['value']

function reviewMetric(
  id: string,
  estimator: string | undefined,
): Metric | undefined {
  if (id === 'A05' || id === 'A10') return id
  if (estimator !== 'p50' && estimator !== 'p85') return undefined
  switch (id) {
    case 'A06':
      return `wait_${estimator}`
    case 'A07':
      return estimator
    case 'A09':
      return `merge_${estimator}`
    default:
      return undefined
  }
}

function reviewPoints(report: TeamReport) {
  const points = new Map<string, Partial<Record<Metric, Value>>>()
  for (const {
    metric_id,
    estimator,
    points: series,
    group,
  } of report.metrics) {
    if (group) continue
    const metric = reviewMetric(metric_id, estimator)
    if (!metric) continue
    for (const { point_start, value } of series) {
      const values = points.get(point_start) ?? {}
      values[metric] = value
      points.set(point_start, values)
    }
  }
  return [...points.entries()].sort(
    ([left], [right]) => Date.parse(right) - Date.parse(left),
  )
}

const steps = {
  day: 'день',
  week: 'неделя',
  month: 'месяц',
  unknown: 'неизвестно',
}

function measurements(values: Partial<Record<Metric, Value>>) {
  return metrics.flatMap(([id, label]) => {
    const value = values[id]
    return value && (value.value !== null || value.bound !== null)
      ? [{ id, label, value }]
      : []
  })
}

function ReportValues({ report }: { report: TeamReport }) {
  const visual = useVisualMode()
  const all = reviewPoints(report)
  const points = all.flatMap(([start, values]) => {
    const observed = measurements(values)
    return observed.length > 0 ? [{ start, values, observed }] : []
  })
  return (
    <>
      <p>
        Период отчёта с <ActivityTime instant={report.period.from} /> до{' '}
        <ActivityTime instant={report.period.to} />
      </p>
      <p>
        Данные на <ActivityTime instant={report.revision.as_of} /> · Шаг:{' '}
        {steps[report.step]}
      </p>
      <RestrictedResults access_limited={report.access_limited} />
      {report.sourceAccessLost && (
        <p role="status">Подключение к источнику потеряло доступ.</p>
      )}
      {report.revision.loading && (
        <p role="status">Данные отчёта ещё загружаются.</p>
      )}
      {points.length === 0 && (
        <EmptyState
          reason={report.revision.loading ? 'history' : 'filters'}
          title="За период нет измеренных значений"
        />
      )}
      {points.length === 0 && (
        <p>
          Для времени ответа нужны даты начала ожидания и первого внешнего
          ответа. Открытые запросы остаются в очереди выше.
        </p>
      )}
      {all.some(([, values]) => values.merge_p50 ?? values.merge_p85) && (
        <p>
          Интервал после ревью считаем по слитым MR с подтверждённым ревью
          человека. MR без такого события и неполные истории вынесены из
          выборки.
        </p>
      )}
      {points.map(({ start, values, observed }) => (
        <section className="cp-mr-queue__report-point" key={start}>
          <h3>
            Интервал с <ActivityTime instant={start} />
          </h3>
          {(values.p50?.reason_code === 'first_external_response' ||
            values.p85?.reason_code === 'first_external_response') && (
            <p>Первый внешний ответ</p>
          )}
          <div className={visual ? 'cp-metric-grid' : 'cp-mr-queue__metrics'}>
            {observed.map(({ id, label, value }) => {
              const showBreakdown =
                id === 'A05' || id === 'A10' || id.startsWith('merge_')
              return visual ? (
                <MetricPointCard
                  key={id}
                  title={label}
                  heading="h4"
                  value={value}
                  showBreakdown={showBreakdown}
                />
              ) : (
                <div key={id} className="cp-surface cp-mr-queue__metric">
                  <h4>{label}</h4>
                  <MetricValue value={value} showBreakdown={showBreakdown} />
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

export function ReviewReport({
  api,
  teamId,
  params,
}: {
  api: ApiClient
  teamId: string
  params: ReportQuery
}) {
  const query = useQuery({
    queryKey: ['team-report', teamId, params],
    queryFn: ({ signal }) => loadReport(api, teamId, params, signal),
    refetchOnMount: 'always',
  })
  if (query.isPending || (query.isFetching && !query.isFetchedAfterMount))
    return <LoadingState />

  if (query.isError) {
    const error = query.error instanceof ApiError ? query.error : undefined
    const correlationId = error?.problem?.correlation_id
    const unavailable =
      error?.kind === 'forbidden' || error?.kind === 'not-found'
    const failure = (
      <ErrorState
        reason={
          query.error instanceof RevisionNotPublished
            ? 'Ревизия отчёта ещё не опубликована'
            : unavailable
              ? 'Отчёт команды недоступен'
              : 'Не удалось загрузить показатели ревью'
        }
        {...(correlationId ? { correlationId } : {})}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
    const transient =
      error?.kind === 'network' || (error?.problem?.status ?? 0) >= 500
    return transient && query.data && !query.data.sourceAccessLost ? (
      <StaleState
        snapshotAt={new Date(query.dataUpdatedAt).toISOString()}
        currentError={failure}
      >
        <ReportValues report={query.data} />
      </StaleState>
    ) : (
      failure
    )
  }
  return <ReportValues report={query.data} />
}
