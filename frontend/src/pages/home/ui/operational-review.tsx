import { useQuery } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { findingRuleTitle, formatFindingLocation } from '@/entities/finding'
import { listFindings, listTasks, loadReport } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { activityPeriod, shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'

export function TaskRisks({
  api,
  project,
  team,
  link,
}: {
  api: ApiClient
  project?: string | undefined
  team?: string | undefined
  link: ScopeLink
}) {
  const params = {
    ...(project && { project_id: project }),
    ...(team && { team_id: team }),
    over_target: true,
    sort: '-age' as const,
    limit: 3,
  }
  const query = useQuery(listTasks(api, params))
  return (
    <section className="cp-ops__panel">
      <h2>Задачи за целевым сроком</h2>
      <p>Три задачи с самым долгим текущим эпизодом работы.</p>
      {!query.isError && query.data?.data.length ? (
        <ul>
          {query.data.data.map((t) => (
            <li key={t.id}>
              <Link
                to={link(generatePath(routePaths.taskDetail, { taskId: t.id }))}
              >
                <strong>{t.title ?? t.key ?? 'Задача'}</strong>
                <small>
                  {[
                    t.key,
                    t.status.name,
                    t.age_seconds !== null &&
                      String(Math.floor(t.age_seconds / 86400)) +
                        ' дн. в работе',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">
          {query.isError
            ? 'Не удалось загрузить сроки задач.'
            : query.isPending
              ? 'Загружаем задачи…'
              : 'Среди доступных задач с настроенным сроком превышений не найдено.'}
        </p>
      )}
      <Link
        className="cp-ops__more"
        to={link(routePaths.taskList, { over_target: 'true', sort: '-age' })}
      >
        Все задачи за сроком →
      </Link>
    </section>
  )
}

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
      ) : (
        <p role="status">
          {query.isError
            ? 'Не удалось загрузить замечания.'
            : query.isPending
              ? 'Загружаем проверки…'
              : 'В доступных результатах нет открытых замечаний этого вида.'}
        </p>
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
  const starts = series?.flatMap((s) =>
    s.points
      .filter((p) => p.value.value !== null && p.value.state === 'ASSESSED')
      .map((p) => p.point_start),
  )
  const start = starts?.sort().at(-1)
  return (
    <section className="cp-ops__panel">
      <h2>Поток задач</h2>
      {start && data ? (
        <>
          <p>
            Неделя с {shortDate(start)} · Расчёт на{' '}
            {shortDate(data.revision.as_of)}
          </p>
          <dl className="cp-ops__facts">
            {metrics.map(([id, label]) => {
              const point = series
                ?.find((s) => s.metric_id === id)
                ?.points.find((p) => p.point_start === start)
              if (
                point?.value.value == null ||
                point.value.state !== 'ASSESSED'
              )
                return null
              return (
                <div key={id}>
                  <dt>{label}</dt>
                  <dd>
                    <Link
                      aria-label={label + ' · ' + String(point.value.value)}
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
                      {point.value.value}
                    </Link>
                  </dd>
                </div>
              )
            })}
          </dl>
        </>
      ) : (
        <p>
          {report.isPending
            ? 'Загружаем недельный расчёт…'
            : report.isError
              ? 'Опубликованный расчёт сейчас недоступен.'
              : 'За период пока нет рассчитанных значений.'}
        </p>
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
