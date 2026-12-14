import { useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { generatePath, Link, useLocation } from 'react-router'
import {
  checkExecution,
  listFindings,
  listBaselines,
  listMergeRequests,
  listProjectTimeline,
  listTasks,
} from '@/shared/api'
import type { ApiClient, TaskDeliveryPaths } from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  routePaths,
  technicalLabels,
} from '@/shared/config'
import {
  activityPeriod,
  operationsLink,
  shortDate,
  weekMs,
} from '../model/operations'
import type { ScopeLink } from '../model/operations'
import type { SectionId } from '../model/workspace-sections'
import { activityCheckUnavailable } from './project-history'
import { TaskDebt } from './task-debt'
import { CloudStatus } from '@/shared/ui'

interface Props {
  api: ApiClient
  project: string
  team: string | undefined
  actions: readonly string[]
  visible: readonly SectionId[]
}
type Panel = Props & { link: ScopeLink }
function Card({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="pv-card" aria-label={title}>
      <div className="pv-between">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Result<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>
  children: (data: T) => ReactNode
}) {
  if (query.isError)
    return (
      <p role="status">
        Не удалось загрузить.{' '}
        <button className="pv-text" onClick={() => void query.refetch()}>
          Повторить
        </button>
      </p>
    )
  if (!query.isSuccess || (query.isFetching && !query.isFetchedAfterMount))
    return <p role="status">Загрузка…</p>
  return children(query.data)
}

function SectionLink({ id, children }: { id: string; children: ReactNode }) {
  const { pathname, search } = useLocation()
  return <Link to={{ pathname, search, hash: '#' + id }}>{children}</Link>
}

function Limited({ actions }: { actions: readonly string[] }) {
  return (
    <small>
      Доступ ограничен.{' '}
      {actions.includes('profile.manage') && (
        <Link to={routePaths.sourceLinks}>Проверить привязки</Link>
      )}
    </small>
  )
}

function Builds({ api, project, link, actions }: Panel) {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  const query = useQuery({
    ...listProjectTimeline(api, project, {
      ...period,
      activity: true,
      limit: 1,
    }),
    refetchOnMount: 'always',
  })
  return (
    <Card
      title="Сборки по неделям"
      action={<SectionLink id="project-activity">Все сборки</SectionLink>}
    >
      <Result query={query}>
        {(data) => {
          if (activityCheckUnavailable(data, 'ci'))
            return <Limited actions={actions} />
          const weeks = data.activity
          if (!weeks?.length || weeks.some((w) => !w.finished_runs))
            return <small>Нет разбивки завершённых сборок.</small>
          const bins = weeks.map((w) => {
            const n = w.finished_runs ?? {}
            const good = n.success ?? 0,
              bad = n.failed ?? 0,
              other = (n.canceled ?? 0) + (n.skipped ?? 0) + (n.unknown ?? 0)
            const end = Math.min(
              Date.parse(w.start) + weekMs,
              Date.parse(period.to),
            )
            return {
              start: w.start,
              end,
              good,
              bad,
              other,
              total: good + bad + other,
            }
          })
          const sum = (key: 'good' | 'bad' | 'other' | 'total') =>
            bins.reduce((s, w) => s + w[key], 0)
          const max = Math.max(1, ...bins.map((w) => w.total))
          return (
            <>
              <div className="pv-stat">
                <b>{sum('bad')}</b> с ошибкой из {sum('total')} завершённых
              </div>
              <div className="pv-bars">
                {bins.map((w) => {
                  const from = shortDate(w.start)
                  const label =
                    from +
                    ' – ' +
                    shortDate(new Date(w.end - 1).toISOString()) +
                    ', ошибок ' +
                    String(w.bad) +
                    ' из ' +
                    String(w.total)
                  return (
                    <Link
                      key={w.start}
                      aria-label={label}
                      title={label}
                      to={link(routePaths.projectTimeline, {
                        from: w.start,
                        to: new Date(w.end).toISOString(),
                        object_kind: 'pipeline',
                        ...(w.bad ? { pipeline_outcome: 'failed' } : {}),
                      })}
                    >
                      <span>
                        <b>{w.bad}</b>
                        <i
                          className="pv-bad"
                          style={{ height: (86 * w.bad) / max }}
                        />
                        <i
                          className="pv-dim"
                          style={{ height: (86 * w.other) / max }}
                        />
                        <i
                          className="pv-ok"
                          style={{ height: (86 * w.good) / max }}
                        />
                      </span>
                      <small>{from}</small>
                    </Link>
                  )
                })}
              </div>
              <div className="pv-key">
                <span>
                  <i className="pv-bad" />
                  Ошибки {sum('bad')}
                </span>
                <span>
                  <i className="pv-ok" />
                  Успех {sum('good')}
                </span>
                <span>
                  <i className="pv-dim" />
                  Прочие {sum('other')}
                </span>
              </div>
              <div className="pv-between">
                <small>Включая сегодня (UTC)</small>
                {data.latest_failed_pipeline && (
                  <Link
                    to={link(
                      generatePath(routePaths.pipeline, {
                        pipelineId: data.latest_failed_pipeline.id,
                      }),
                    )}
                  >
                    Последний сбой
                  </Link>
                )}
              </div>
              {data.access_limited && <Limited actions={actions} />}
            </>
          )
        }}
      </Result>
    </Card>
  )
}

function Reviews({ api, project, link, actions }: Panel) {
  const query = useQuery({
    ...listMergeRequests(api, {
      project_id: project,
      state: 'open',
      sort: 'opened_at',
      limit: 50,
    }),
    refetchOnMount: 'always',
  })
  const [more, setMore] = useState(false)
  return (
    <Card
      title="Открытые запросы на слияние"
      action={<Link to={link(routePaths.mergeRequestQueue)}>Ревью</Link>}
    >
      <Result query={query}>
        {(page) => {
          const since = (v: string) =>
            Math.max(
              0,
              Math.floor((query.dataUpdatedAt - Date.parse(v)) / 86400000),
            )
          const groups = [
            ['Больше 14 дней', 15, Infinity],
            ['8–14 дней', 8, 14],
            ['До 7 дней', 0, 7],
          ] as const
          const old = page.data.filter((m) => since(m.opened_at) > 14).length
          return (
            <>
              <div className="pv-stat">
                <b>{old}</b> из {page.data.length} открыты дольше двух недель
              </div>
              {groups.map(([label, lo, hi]) => {
                const rows = page.data.filter(
                  (m) => since(m.opened_at) >= lo && since(m.opened_at) <= hi,
                )
                return (
                  <div key={label} className="pv-group">
                    <small>{label}</small>
                    <div>
                      {(more ? rows : rows.slice(0, 10)).map((m) => (
                        <Link
                          key={m.id}
                          className={lo === 15 ? 'pv-old' : ''}
                          title={m.title ?? m.id}
                          to={link(
                            generatePath(routePaths.mergeRequestSummary, {
                              mr: m.id,
                            }),
                            { head_sha: m.head_sha },
                          )}
                        >
                          {m.iid != null
                            ? '#' + String(m.iid)
                            : (m.title ?? 'MR')}
                          {m.draft ? ' (черновик)' : ''}
                        </Link>
                      ))}
                      {!rows.length && '—'}
                      {!more && rows.length > 10 && (
                        <button
                          className="pv-text"
                          onClick={() => {
                            setMore(true)
                          }}
                        >
                          +{rows.length - 10}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
              <small>
                {page.next_cursor
                  ? 'Показаны 50 самых старых запросов'
                  : 'Срок считаем с даты открытия запроса'}
              </small>
              {page.access_limited && <Limited actions={actions} />}
            </>
          )
        }}
      </Result>
    </Card>
  )
}

function DeliveryRows({
  data,
  link,
}: {
  data: TaskDeliveryPaths
  link: ScopeLink
}) {
  const [selected, setSelected] = useState<number>()
  const all = data.rows
  const mr = all.filter((r) => r.mr_state === 'confirmed' && r.mr)
  const ci = mr.filter((r) => r.ci_state === 'confirmed' && r.pipeline)
  const steps = [all, mr, ci, all.filter((r) => !ci.includes(r))]
  const titles = ['Задачи', 'Есть MR', 'Есть сборка']
  const pick = (i: number) => {
    setSelected(i === selected ? undefined : i)
  }
  return (
    <>
      <small>
        {shortDate(data.from)} – {shortDate(data.as_of)}, сначала задачи с
        подтверждёнными связями
      </small>
      <div className="pv-flow">
        {titles.map((title, i) => (
          <button
            key={title}
            aria-pressed={i === selected}
            onClick={() => {
              pick(i)
            }}
          >
            <b>{steps[i]?.length}</b>
            {title}
          </button>
        ))}
      </div>
      <button
        className="pv-text"
        aria-pressed={selected === 3}
        onClick={() => {
          pick(3)
        }}
      >
        Без полной цепочки ({all.length - ci.length})
      </button>
      {selected !== undefined && (
        <div className="pv-list">
          {steps[selected]?.map((r) => (
            <div key={r.task.id}>
              <Link
                to={link(
                  generatePath(routePaths.taskDetail, { taskId: r.task.id }),
                )}
                title={r.task.title ?? ''}
              >
                {r.task.display_key ?? 'Задача'}
              </Link>
              {r.mr && r.mr_state === 'confirmed' ? (
                <Link
                  to={link(
                    generatePath(routePaths.mergeRequestSummary, {
                      mr: r.mr.object.id,
                    }),
                    r.mr.head_sha ? { head_sha: r.mr.head_sha } : {},
                  )}
                >
                  {r.mr.object.display_key ?? 'MR'}
                </Link>
              ) : (
                <small>
                  {r.mr_state === 'not_confirmed'
                    ? 'MR не подтверждён'
                    : 'MR недоступен'}
                </small>
              )}
              {r.pipeline && r.ci_state === 'confirmed' ? (
                <Link
                  to={link(
                    generatePath(routePaths.pipeline, {
                      pipelineId: r.pipeline.object.id,
                    }),
                  )}
                >
                  {contractLabel(contractLabels.ciOutcome, r.pipeline.outcome)}
                </Link>
              ) : (
                <small>
                  {r.ci_state === 'not_confirmed'
                    ? 'Связь не подтверждена'
                    : 'Нет данных CI'}
                </small>
              )}
            </div>
          ))}
          {!steps[selected]?.length && <small>В выборке таких задач нет</small>}
        </div>
      )}
    </>
  )
}

function Delivery({ api, project, team, link, actions }: Panel) {
  const query = useQuery({
    ...listTasks(api, {
      project_id: project,
      ...(team && { team_id: team }),
      delivery_paths: true,
      limit: 1,
    }),
    refetchOnMount: 'always',
  })
  return (
    <>
      <Card
        title="Путь задачи"
        action={
          <Link to={{ ...link(routePaths.taskList), hash: '#kanban' }}>
            Канбан
          </Link>
        }
      >
        <Result query={query}>
          {(page) => (
            <>
              {page.delivery_paths?.rows.length ? (
                <DeliveryRows data={page.delivery_paths} link={link} />
              ) : (
                <small>Нет доступных цепочек задач.</small>
              )}
              {(page.access_limited || page.delivery_paths?.access_limited) && (
                <Limited actions={actions} />
              )}
              <div className="pv-between">
                <Link to={link(routePaths.projectSprints)}>Спринты</Link>
                <SectionLink id="project-task-aging">Сроки задач</SectionLink>
              </div>
            </>
          )}
        </Result>
      </Card>
      {query.isSuccess &&
        query.isFetchedAfterMount &&
        query.data.delivery_paths &&
        (query.data.delivery_paths.debt_history?.length ||
        query.data.delivery_paths.debt_unavailable ? (
          <div className="pv-debt">
            <Card title="Изменения техдолга">
              <TaskDebt data={query.data.delivery_paths} link={link} />
            </Card>
          </div>
        ) : null)}
    </>
  )
}

function Baselines({ api, project, link, actions, visible }: Panel) {
  const quality =
    actions.includes('findings.read') && visible.includes('quality')
  const q = useQuery({
    ...listBaselines(api, project, { includeComponentComplexity: quality }),
    refetchOnMount: 'always',
  })
  const [expanded, expand] = useState(false)
  const [component, select] = useState<string>()
  const path = generatePath(routePaths.baselines, { projectId: project })
  return (
    <>
      <Card title="Базовые линии" action={<Link to={link(path)}>Матрица</Link>}>
        <Result query={q}>
          {({ data, components }) => {
            if (!data.length)
              return (
                <small>
                  Нет баз для сравнения. Проверьте матрицу проверок.
                </small>
              )
            const byComponent = new Map<string, typeof data>()
            for (const row of data) {
              const rows = byComponent.get(row.component_id) ?? []
              rows.push(row)
              byComponent.set(row.component_id, rows)
            }
            const groups = Array.from(byComponent, ([id, rows]) => ({
              id,
              rows,
              name:
                (rows[0]?.component_path_prefix ??
                  components?.find((c) => c.id === id)?.path_prefix ??
                  '') ||
                'Репозиторий',
              ready: rows.filter((r) => r.state === 'ready' && r.report_id)
                .length,
            })).sort(
              (a, b) => a.ready / a.rows.length - b.ready / b.rows.length,
            )
            const ready = groups.reduce((n, g) => n + g.ready, 0)
            const chosen = groups.find((g) => g.id === component)
            return (
              <>
                <div className="pv-stat">
                  <b>{ready}</b> из {data.length} готовы для сравнения
                </div>
                {(expanded ? groups : groups.slice(0, 3)).map((g) => (
                  <button
                    type="button"
                    className="pv-line"
                    key={g.id}
                    aria-pressed={g === chosen}
                    onClick={() => {
                      select(chosen === g ? undefined : g.id)
                    }}
                  >
                    <span>{g.name}</span>
                    <span className="pv-track pv-hatch">
                      <i
                        className="pv-ok"
                        style={{
                          width: String((100 * g.ready) / g.rows.length) + '%',
                        }}
                      />
                    </span>
                    <b>
                      {g.ready}/{g.rows.length}
                    </b>
                  </button>
                ))}
                <div className="pv-between">
                  <small>Штриховкой отмечены проверки без базы</small>
                  {groups.length > 3 && (
                    <button
                      className="pv-text"
                      onClick={() => {
                        expand(!expanded)
                        select(undefined)
                      }}
                    >
                      {expanded
                        ? 'Свернуть'
                        : 'Все компоненты (' + String(groups.length) + ')'}
                    </button>
                  )}
                </div>
                {chosen && (
                  <div className="pv-list">
                    {chosen.rows.map((r) => (
                      <div key={r.language + '/' + r.analysis_kind}>
                        <span>
                          {r.language},{' '}
                          {contractLabel(
                            technicalLabels.analysisKind,
                            r.analysis_kind,
                          )}
                        </span>
                        {r.report_id && r.state === 'ready' ? (
                          <Link
                            to={link(
                              generatePath(routePaths.baselineReport, {
                                projectId: project,
                                reportId: r.report_id,
                              }),
                            )}
                          >
                            Отчёт
                          </Link>
                        ) : (
                          <b>Нет базы</b>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )
          }}
        </Result>
      </Card>
      {quality && (
        <Card
          title="Сложность кода"
          action={<SectionLink id="project-code">По компонентам</SectionLink>}
        >
          <Result query={q}>
            {(page) => {
              const rows = (page.component_complexity ?? [])
                .flatMap((r) =>
                  r.state === 'measured' &&
                  r.measured_functions &&
                  r.functions_above_threshold != null &&
                  r.ccn_threshold != null
                    ? [
                        {
                          ...r,
                          share:
                            r.functions_above_threshold / r.measured_functions,
                        },
                      ]
                    : [],
                )
                .sort((a, b) => b.share - a.share)
              return rows.length ? (
                <>
                  <small>Доля функций со сложностью выше порога CCN</small>
                  <div className="pv-heat">
                    {rows.slice(0, 8).map((r) => (
                      <Link
                        key={r.component_id + '/' + r.language}
                        to={link(
                          generatePath(routePaths.componentOverview, {
                            componentId: r.component_id,
                          }),
                        )}
                        style={{
                          background:
                            'color-mix(in srgb,var(--ws-accent) ' +
                            String(Math.min(22, 4 + 50 * r.share)) +
                            '%,var(--ws-surface))',
                        }}
                      >
                        <span>
                          {r.component_path ||
                            (r.repository_name ?? 'Весь репозиторий')}{' '}
                          ({r.language})
                        </span>
                        <b>
                          {(100 * r.share).toLocaleString('ru-RU', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          %
                        </b>
                        <small>
                          {r.functions_above_threshold} из{' '}
                          {r.measured_functions} при CCN &gt; {r.ccn_threshold}
                        </small>
                      </Link>
                    ))}
                  </div>
                  <small>
                    Измерений по компонентам и языкам — {rows.length}
                    {rows.length > 8 ? ', показаны первые 8' : ''}
                  </small>
                </>
              ) : (
                <small>Пока нет полных измерений функций.</small>
              )
            }}
          </Result>
        </Card>
      )}
    </>
  )
}
function Cloud({ api, project, link }: Panel) {
  const query = useQuery({
    ...checkExecution(api, project),
    refetchOnMount: 'always',
    refetchInterval: 30000,
  })
  return (
    <Card
      title="Облачные проверки"
      action={
        <Link
          to={link(
            generatePath(routePaths.ciConfiguration, { projectId: project }),
          )}
        >
          Запуски
        </Link>
      }
    >
      <Result query={query}>
        {(data) =>
          data.mode === 'cloud' ? (
            <CloudStatus data={data} />
          ) : (
            <small>Проверки выполняет ваш CI.</small>
          )
        }
      </Result>
    </Card>
  )
}
function Findings({
  api,
  project,
  link,
  actions,
  kind,
}: Panel & { kind: 'code' | 'docs' }) {
  const q = useQuery({
    ...listFindings(api, {
      project_id: project,
      finding_kind: kind,
      state: 'open',
      sort: '-severity',
      limit: 3,
    }),
    refetchOnMount: 'always',
  })
  const filters = { finding_kind: kind }
  return (
    <Card
      title={kind === 'code' ? 'Замечания к коду' : 'Документация'}
      action={<Link to={link(routePaths.findings, filters)}>Находки</Link>}
    >
      <Result query={q}>
        {(page) => {
          const counts = page.state_counts
          const labels = [
            ['open', 'Открыто'],
            ['newly_observed', 'Впервые замечено'],
            ['resolved', 'Исправлено'],
            ['accepted_risk', 'Риск принят'],
          ] as const
          const max = Math.max(1, ...labels.map(([k]) => counts?.[k] ?? 0))
          return (
            <>
              {counts && Object.keys(counts).length ? (
                labels.map(([key, title]) => (
                  <Link
                    key={key}
                    className="pv-line"
                    to={link(routePaths.findings, { ...filters, state: key })}
                  >
                    <span>{title}</span>
                    <span className="pv-track">
                      <i
                        className={key === 'resolved' ? 'pv-ok' : 'pv-ink'}
                        style={{
                          width: String((100 * (counts[key] ?? 0)) / max) + '%',
                        }}
                      />
                    </span>
                    <b>{counts[key] ?? 0}</b>
                  </Link>
                ))
              ) : (
                <small>Нет доступной статистики находок</small>
              )}
              {page.access_limited && <Limited actions={actions} />}
              {kind === 'docs' && actions.includes('docs.read') && (
                <SectionLink id="project-documents-title">
                  Документы проекта
                </SectionLink>
              )}
            </>
          )
        }}
      </Result>
    </Card>
  )
}

export default function VisualOverview(props: Props) {
  const { actions, project, team, visible } = props
  const panel = { ...props, link: operationsLink(project, team) }
  const tasks = actions.includes('tasks.read') && visible.includes('flow')
  const ci = actions.includes('ci.read')
  const quality = visible.includes('quality')
  const delivery = visible.includes('delivery')
  const findings = actions.includes('findings.read')
  return (
    <div className="pv-grid">
      {delivery && ci && actions.includes('tasks.read') && (
        <Builds {...panel} />
      )}
      {delivery && actions.includes('mr.read') && <Reviews {...panel} />}
      {tasks && <Delivery {...panel} />}
      {(delivery || quality) && ci && <Baselines {...panel} />}
      {(delivery || quality) && actions.includes('check_profiles.manage') && (
        <Cloud {...panel} />
      )}
      {quality && findings && <Findings {...panel} kind="code" />}
      {visible.includes('docs') &&
        (findings ? (
          <Findings {...panel} kind="docs" />
        ) : (
          <Card title="Документация">
            <SectionLink id="project-documents-title">
              Открыть документы проекта
            </SectionLink>
          </Card>
        ))}
    </div>
  )
}
