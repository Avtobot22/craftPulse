import { QueueComposition } from './queue-composition'
import { useContext, useState } from 'react'
import { DisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import { useQuery } from '@tanstack/react-query'
import { ActivityTime } from '@/entities/activity'
import { useVisualMode } from '@/shared/lib/visual-mode'
import {
  comparisonScale,
  visualReading,
  MetricComparison,
  MetricPeriodTable,
  MetricPointCard,
  MetricValue,
} from '@/entities/metric'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, loadReport, RevisionNotPublished } from '@/shared/api'
import type { ApiClient, ReportQuery, TeamReport } from '@/shared/api'
import {
  SingleSelect,
  EmptyState,
  ErrorState,
  LoadingState,
  StaleState,
  SectionTitle,
} from '@/shared/ui'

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
      {!visual && (
        <>
          {' '}
          <p>
            Период отчёта с <ActivityTime instant={report.period.from} /> до{' '}
            <ActivityTime instant={report.period.to} />
          </p>
          <p>
            Данные на <ActivityTime instant={report.revision.as_of} /> · Шаг:{' '}
            {steps[report.step]}
          </p>
        </>
      )}{' '}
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
      {!visual &&
        all.some(([, values]) => values.merge_p50 ?? values.merge_p85) && (
          <p>
            Интервал после ревью считаем по слитым MR с подтверждённым ревью
            человека. MR без такого события и неполные истории вынесены из
            выборки.
          </p>
        )}
      {visual ? (
        <ReviewTrends all={all} report={report} />
      ) : (
        points.map(({ start, values, observed }) => (
          <section className="cp-mr-queue__report-point" key={start}>
            <h3>
              Интервал с <ActivityTime instant={start} />
            </h3>
            {(values.p50?.reason_code === 'first_external_response' ||
              values.p85?.reason_code === 'first_external_response') && (
              <p>Первый внешний ответ</p>
            )}
            <div className="cp-mr-queue__metrics">
              {observed.map(({ id, label, value }) => {
                const showBreakdown =
                  id === 'A05' || id === 'A10' || id.startsWith('merge_')
                return (
                  <div key={id} className="cp-surface cp-mr-queue__metric">
                    <h4>{label}</h4>
                    <MetricValue value={value} showBreakdown={showBreakdown} />
                  </div>
                )
              })}
            </div>
          </section>
        ))
      )}
    </>
  )
}

const reviewKpis = [
  ['wait_p50', 'Ожидание P50'],
  ['wait_p85', 'Ожидание P85'],
  ['A05', 'Запросы в очереди ревью'],
  ['A10', 'Доля MR без ревьюера'],
] as const

function ReviewTrends({
  report,
  all,
}: {
  report: TeamReport
  all: ReturnType<typeof reviewPoints>
}) {
  const [selected, setSelected] = useState('')
  const [resultId, setResultId] = useState('')
  const timeZone =
    useContext(DisplayTimeFormatter)?.resolvedOptions().timeZone ?? 'UTC'
  const active = all.find(([start]) => start === selected) ?? all[0]
  if (!active) return null
  const [step, values] = active
  const domain = all.map(([start]) => start)
  const timeline = {
    step: report.step,
    selected: step,
    domain,
    timeZone,
    onSelect: setSelected,
  }
  const date = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  })
  const rows = metrics.flatMap(([id, name]) => {
    const points = all.flatMap(([point_start, measures]) => {
      const value = measures[id]
      return value ? [{ point_start, value }] : []
    })
    return points.length ? [{ id, name, points }] : []
  })
  const waiting = rows
    .filter(({ id }) => id.startsWith('wait_'))
    .map((row) => ({
      ...row,
      name: row.id === 'wait_p50' ? 'Медиана · P50' : '85-й процентиль · P85',
    }))
  const results = rows.filter(
    ({ id }) => id === 'p50' || id === 'p85' || id.startsWith('merge_'),
  )
  const result = results.find((r) => r.id === resultId) ?? results[0]
  const current = result && values[result.id]
  const prior =
    result && (!current || !visualReading(current).measured)
      ? result.points.find(
          (p) =>
            Date.parse(p.point_start) < Date.parse(step) &&
            p.value.state === 'ASSESSED' &&
            visualReading(p.value).measured,
        )
      : undefined
  const resultName = (id: string) =>
    (id.startsWith('merge_') ? 'От ревью до слияния' : 'Первый ответ') +
    (id.endsWith('p50') ? ' · P50' : ' · P85')
  const scale = comparisonScale(
    [values.wait_p50, values.wait_p85].flatMap((v) => v ?? []),
  )
  return (
    <>
      <div className="cp-metric-dashboard__head">
        <details className="cp-review-info">
          <summary>Период и методика · {steps[report.step]}</summary>
          <p>
            Период отчёта с <ActivityTime instant={report.period.from} /> до{' '}
            <ActivityTime instant={report.period.to} />. Данные на{' '}
            <ActivityTime instant={report.revision.as_of} />.
          </p>
          <p>
            Ожидание считается для открытых MR без первого ответа. P50 —
            медиана. У 85 % запросов ожидание не превышает P85. Доля без
            ревьюера учитывает только MR с доступным полем ревьюера.
          </p>
          {rows.some((r) => r.id.startsWith('merge_')) && (
            <p>
              От ревью до слияния учитываются слитые MR с подтверждённым ревью
              человека и полной историей.
            </p>
          )}
        </details>
        {all.length > 1 ? (
          <label>
            Интервал с{' '}
            <SingleSelect
              value={step}
              onValueChange={setSelected}
              options={domain.map((start) => ({
                value: start,
                content: date.format(new Date(start)),
              }))}
            />
          </label>
        ) : (
          <span>
            Интервал с <ActivityTime instant={step} />
          </span>
        )}
      </div>
      <div className="cp-metric-kpis">
        {reviewKpis.map(([id, label]) => {
          const row = rows.find((item) => item.id === id)
          return (
            row && (
              <MetricPointCard
                key={id}
                title={label}
                value={values[id]}
                showBreakdown={id === 'A05' || id === 'A10'}
                history={{ ...timeline, points: row.points }}
                scale={scale}
              />
            )
          )
        })}
      </div>
      <MetricComparison
        title="Динамика ожидания ревью"
        rows={waiting}
        timeline={timeline}
      />
      <div className="cp-metric-duo">
        {!report.access_limited && (
          <QueueComposition
            all={all}
            step={step}
            onSelect={setSelected}
            timeZone={timeZone}
          />
        )}
        {result && (
          <section className="cp-metric-section cp-review-result">
            <SectionTitle as="h3">Первый ответ и слияние</SectionTitle>
            {results.length > 1 && (
              <SingleSelect
                aria-label="Время ответа или слияния"
                value={result.id}
                onValueChange={setResultId}
                options={results.map((r) => ({
                  value: r.id,
                  content: resultName(r.id),
                }))}
              />
            )}
            <MetricPointCard
              key={result.id}
              title={resultName(result.id)}
              heading="h4"
              value={current}
              showBreakdown={result.id.startsWith('merge_')}
              history={{ ...timeline, points: result.points }}
            />
            {prior && (
              <button
                className="cp-review-result__prior"
                type="button"
                onClick={() => {
                  setSelected(prior.point_start)
                }}
              >
                Предыдущая оценка · {date.format(new Date(prior.point_start))} ·{' '}
                {visualReading(prior.value).label}
                {prior.value.low_sample && ' · Малая выборка'}
              </button>
            )}
          </section>
        )}
      </div>
      <MetricPeriodTable
        title="Детализация и сравнение периодов"
        rows={rows}
        timeline={timeline}
      />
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
