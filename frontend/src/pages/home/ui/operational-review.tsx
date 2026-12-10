import { EmptyState } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { findingRuleTitle, formatFindingLocation } from '@/entities/finding'
import { listFindings, loadReport } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { activityPeriod, shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'

export function QualityChecks({
  api,
  project,
  kind,
  link,
  docs,
}: {
  api: ApiClient
  project: string
  kind: 'docs' | 'code'
  link: ScopeLink
  docs: boolean
}) {
  const query = useQuery(
    listFindings(api, {
      project_id: project,
      finding_kind: kind,
      state: 'open',
      sort: '-severity',
      limit: 3,
    }),
  )
  const counts = query.isError ? undefined : query.data?.state_counts
  const isDoc = kind === 'docs'
  return (
    <section className="cp-ops__panel">
      <h2>{isDoc ? 'Качество документации' : 'Качество кода'}</h2>
      <p>
        {isDoc
          ? 'Открытые замечания к материалам проекта.'
          : 'Открытые замечания анализаторов по файлам проекта.'}
      </p>
      {counts && Object.keys(counts).length > 0 && (
        <dl className="cp-ops__facts">
          {(
            [
              ['open', 'Открыто'],
              ['resolved', 'Исправлено'],
              ['newly_observed', 'Впервые обнаружено'],
              ['accepted_risk', 'Риск принят'],
              ['false_positive', 'Ложное срабатывание'],
              ['not_applicable', 'Неприменимо'],
            ] as const
          )
            .filter(([state]) => state === 'open' || (counts[state] ?? 0) > 0)
            .map(([state, label]) => (
              <div key={state}>
                <dt>{label}</dt>
                <dd>
                  <Link
                    aria-label={label + ' · ' + String(counts[state] ?? 0)}
                    to={link(routePaths.findings, {
                      finding_kind: kind,
                      state,
                    })}
                  >
                    {counts[state] ?? 0}
                  </Link>
                </dd>
              </div>
            ))}
        </dl>
      )}
      {!query.isError && query.data?.data.length ? (
        <ul>
          {query.data.data.map((f) => (
            <li key={f.id}>
              <Link
                to={link(
                  generatePath(routePaths.findingDetail, { findingId: f.id }),
                )}
              >
                <strong>{findingRuleTitle(kind, f.rule_id)}</strong>
                <small>
                  {f.location ? formatFindingLocation(f.location) : f.rule_id}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      ) : query.isError || query.isPending ? (
        <p role="status">
          {query.isError
            ? 'Не удалось загрузить замечания.'
            : 'Загружаем проверки…'}
        </p>
      ) : (
        <EmptyState title="В доступных результатах нет открытых замечаний этого вида." />
      )}
      <Link
        className="cp-ops__more"
        to={link(routePaths.findings, { finding_kind: kind })}
      >
        Все результаты {isDoc ? 'проверки документов' : 'анализа кода'} →
      </Link>
      {isDoc && docs && (
        <Link
          className="cp-ops__more"
          to={generatePath(routePaths.serviceDocuments)}
        >
          Документы по сервисам →
        </Link>
      )}
    </section>
  )
}

const metrics = [
  ['T04', 'Начали'],
  ['T05', 'Впервые завершили'],
  ['T12', 'В работе на конец недели'],
] as const
export function TaskFlow({
  api,
  project,
  team,
  link,
}: {
  api: ApiClient
  project?: string | undefined
  team: string
  link: ScopeLink
}) {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  const params = {
    ...period,
    step: 'week' as const,
    ...(project && { project_id: [project] }),
  }
  const report = useQuery({
    queryKey: ['team-report', team, params],
    queryFn: ({ signal }) => loadReport(api, team, params, signal),
  })
  const data = report.isError ? undefined : report.data
  const series = data?.metrics.filter(
    (s) =>
      !s.estimator && !s.group && metrics.some(([id]) => id === s.metric_id),
  )
  const weeks = [
    ...new Set(
      series?.flatMap((row) => row.points.map((point) => point.point_start)),
    ),
  ]
    .sort()
    .map((start) => ({
      start,
      values: metrics.map(
        ([id]) =>
          series
            ?.find((row) => row.metric_id === id)
            ?.points.find((point) => point.point_start === start)?.value,
      ),
    }))
  const hasValue = weeks.some(({ values }) =>
    values.some((value) => value?.state === 'ASSESSED' && value.value !== null),
  )
  const maximum = (from: number, to: number) =>
    Math.max(
      1,
      ...weeks.flatMap(({ values }) =>
        values
          .slice(from, to)
          .map((value) =>
            value?.state === 'ASSESSED' ? (value.value ?? 0) : 0,
          ),
      ),
    )
  const flowMax = maximum(0, 2)
  const wipMax = maximum(2, 3)

  return (
    <section className="cp-ops__panel">
      <h2>Поток задач</h2>
      {hasValue && data ? (
        <>
          <p>
            Задач за неделю · Расчёт на {shortDate(data.revision.as_of)}
            {data.access_limited && ' · Только доступные источники'}
          </p>
          {weeks.length === 1 && <p>Доступен один недельный снимок.</p>}
          <figure className="cp-task-flow" aria-label="Недельный поток задач">
            <figcaption className="cp-task-flow__key">
              <span>■ Начали</span>
              <span>▧ Впервые завершили</span>
              <span>◆ В работе</span>
            </figcaption>
            <div className="cp-task-flow__scales">
              <span>Начало и завершение · 0–{flowMax}</span>
              <span>В работе · отдельная шкала 0–{wipMax}</span>
            </div>
            <ol>
              {weeks.map(({ start, values }) => {
                const end = Date.parse(start) + 7 * 86400000
                const partial =
                  Date.parse(start) < Date.parse(data.period.from) ||
                  end >
                    Math.min(
                      Date.parse(data.period.to),
                      Date.parse(data.revision.as_of),
                    )
                return (
                  <li key={start}>
                    <span>
                      {shortDate(start)}
                      {partial && <small>Неполная</small>}
                    </span>
                    {metrics.map(([id, label], index) => {
                      const value = values[index]
                      if (value?.value == null || value.state !== 'ASSESSED') {
                        return (
                          <span
                            key={id}
                            title={label + ' · Нет расчёта'}
                            aria-label={label + ' · Нет расчёта'}
                          >
                            —
                          </span>
                        )
                      }
                      const limit = index === 2 ? wipMax : flowMax
                      return (
                        <Link
                          key={id}
                          data-metric={id}
                          aria-label={
                            label +
                            ' · ' +
                            shortDate(start) +
                            ' · ' +
                            String(value.value) +
                            ' задач'
                          }
                          to={link(
                            generatePath(routePaths.metricCohort, {
                              revisionId: data.revision.id,
                              metricId: id,
                              pointStart: start,
                            }),
                            {
                              ...period,
                              step: 'week',
                              revision_id: data.revision.id,
                            },
                          )}
                        >
                          <span
                            className="cp-task-flow__bar"
                            aria-hidden="true"
                            style={{
                              width: String((value.value / limit) * 100) + '%',
                            }}
                          />
                          <strong>{value.value}</strong>
                        </Link>
                      )
                    })}
                  </li>
                )
              })}
            </ol>
          </figure>
        </>
      ) : report.isPending || report.isError ? (
        <p>
          {report.isPending
            ? 'Загружаем недельный расчёт…'
            : 'Опубликованный расчёт сейчас недоступен.'}
        </p>
      ) : (
        <EmptyState title="За период пока нет рассчитанных значений." />
      )}
      <Link
        className="cp-ops__more"
        to={link(routePaths.teamReport, { ...period, step: 'week' })}
      >
        Динамика и методика отчёта →
      </Link>
    </section>
  )
}
