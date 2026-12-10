import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, generatePath, useSearchParams } from 'react-router'
import { getPipeline, listProjectTimeline } from '@/shared/api'
import type { ApiClient, ProjectTimelinePageData } from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  pipelineCompletionLabels,
  routePaths,
} from '@/shared/config'
import {
  DataTable,
  SingleSelect,
  EmptyState,
  HistoryDisclosure,
} from '@/shared/ui'
import { PipelineMeasures } from './pipeline-measures'
import { activityPeriod, shortDate, weekMs } from '../model/operations'
import type { ScopeLink } from '../model/operations'
import './build-outcomes.css'
import { activitySeries, ProjectHistory } from './project-history'

function ActivityChart({
  weeks,
  period,
  link,
  actions,
}: {
  weeks: NonNullable<ProjectTimelinePageData['activity']>
  period: BuildPeriod
  link: ScopeLink
  actions?: readonly string[]
}) {
  const [selection, setSelection] = useState<(typeof activitySeries)[number]>(
    activitySeries[0],
  )
  const kinds = activitySeries.filter(
    ({ action }) => !actions || actions.includes(action),
  )
  const picked =
    kinds.find(({ key }) => key === selection.key) ??
    kinds[0] ??
    activitySeries[0]
  const max = Math.max(1, ...weeks.map((w) => w[picked.key]))
  return (
    <>
      <div className="cp-ops__series" role="group" aria-label="Вид событий">
        {kinds.map((k) => (
          <Button
            view="outlined"
            size="m"
            type="button"
            key={k.key}
            selected={picked.key === k.key}
            onClick={() => {
              setSelection(k)
            }}
          >
            {k.label}{' '}
            <b>
              {weeks.reduce((n, w) => n + w[k.key], 0).toLocaleString('ru-RU')}
            </b>
          </Button>
        ))}
      </div>
      <div
        className="cp-ops__plot"
        role="group"
        aria-label={picked.label + ' по неделям'}
      >
        {weeks.map((w) => {
          const to = new Date(
            Math.min(Date.parse(w.start) + weekMs, Date.parse(period.to)),
          ).toISOString()
          const weekLabel =
            shortDate(w.start) +
            ' – ' +
            shortDate(new Date(Date.parse(to) - 1).toISOString())
          return (
            <Link
              key={w.start}
              aria-label={
                weekLabel +
                ', ' +
                picked.label +
                ', событий ' +
                String(w[picked.key])
              }
              title={weekLabel + ' · событий ' + String(w[picked.key])}
              to={link(routePaths.projectTimeline, {
                from: w.start,
                to,
                object_kind: picked.filter,
              })}
            >
              <div className="cp-ops__track">
                <b>{w[picked.key]}</b>
                <span
                  style={{ height: String((w[picked.key] / max) * 78) + '%' }}
                />
              </div>
              <small>{shortDate(w.start)}</small>
            </Link>
          )
        })}
      </div>
      {picked.key === 'documents' && (
        <p className="cp-ops__note">
          Здесь учитываются версии с известным временем изменения. Доступные
          файлы и страницы Confluence перечислены в документах проекта.
        </p>
      )}
      <p className="cp-ops__note">
        Число событий за неделю с понедельника, UTC. Выберите столбец, чтобы
        открыть записи за эти даты.
      </p>
    </>
  )
}

type BuildOutcome = keyof typeof pipelineCompletionLabels
interface BuildPeriod {
  from: string
  to: string
}
type BuildChartMode = 'count' | 'share'

const buildOutcomes = Object.keys(pipelineCompletionLabels) as BuildOutcome[]
const outcomeMarks: Record<BuildOutcome, string> = {
  success: '✓',
  failed: '×',
  canceled: '■',
  skipped: '–',
  unknown: '?',
}
const buildCount = new Intl.NumberFormat('ru-RU')
const buildShare = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})

function outcomeLink(
  link: ScopeLink,
  period: BuildPeriod,
  outcome: BuildOutcome,
) {
  return link(routePaths.projectTimeline, {
    ...period,
    object_kind: 'pipeline',
    pipeline_outcome: outcome,
  })
}

function outcomeWeeks(
  bins: NonNullable<ProjectTimelinePageData['activity']>,
  period: BuildPeriod,
) {
  const selectedStart = Date.parse(period.from)
  const selectedEnd = Date.parse(period.to)
  return bins.flatMap((bin) => {
    const weekStart = Date.parse(bin.start)
    const from = Math.max(weekStart, selectedStart)
    const to = Math.min(weekStart + weekMs, selectedEnd)
    if (from >= to) return []
    const interval = {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    }
    return [
      {
        label: `${shortDate(interval.from)} – ${shortDate(new Date(to - 1).toISOString())}`,
        interval,
        partial: from !== weekStart || to !== weekStart + weekMs,
        counts: bin.finished_runs ?? {},
        total: buildOutcomes.reduce(
          (sum, outcome) => sum + (bin.finished_runs?.[outcome] ?? 0),
          0,
        ),
      },
    ]
  })
}

type OutcomeWeek = ReturnType<typeof outcomeWeeks>[number]

function weekOutcomeLabel(
  week: OutcomeWeek,
  outcome: BuildOutcome,
  count: number,
) {
  return `${week.label}${week.partial ? ', неполная неделя' : ''}. ${pipelineCompletionLabels[outcome]}: ${buildCount.format(count)} из ${buildCount.format(week.total)} (${buildShare.format(count / week.total)})`
}

function OutcomeChart({
  weeks,
  link,
  mode,
}: {
  weeks: OutcomeWeek[]
  link: ScopeLink
  mode: BuildChartMode
}) {
  const maximum = Math.max(0, ...weeks.map(({ total }) => total))
  return (
    <figure
      className="cp-build-outcomes__figure"
      aria-labelledby="build-outcomes-chart"
    >
      <figcaption id="build-outcomes-chart">
        {mode === 'count'
          ? 'Число завершённых сборок'
          : 'Доля от завершённых сборок'}
      </figcaption>
      <div className="cp-build-outcomes__axis" aria-hidden="true">
        <span>Неделя</span>
        <div>
          <span>0</span>
          <span>
            {mode === 'share'
              ? '100 %'
              : maximum > 0
                ? buildCount.format(maximum)
                : ''}
          </span>
        </div>
        <span>Всего</span>
      </div>
      <ol
        className="cp-build-outcomes__weeks"
        role="list"
        aria-label="Исходы по неделям"
      >
        {weeks.map((week) => (
          <li key={week.interval.from} className="cp-build-outcomes__week">
            <div className="cp-build-outcomes__date">
              <span>{week.label}</span>
              {week.partial && <small>Неполная неделя</small>}
            </div>
            <div className="cp-build-outcomes__track">
              {week.total > 0 && (
                <div
                  className="cp-build-outcomes__bar"
                  style={{
                    width:
                      mode === 'share'
                        ? '100%'
                        : String((week.total / maximum) * 100) + '%',
                  }}
                >
                  {buildOutcomes.map((outcome) => {
                    const count = week.counts[outcome] ?? 0
                    if (count === 0) return null
                    const label = weekOutcomeLabel(week, outcome, count)
                    return (
                      <Link
                        key={outcome}
                        className="cp-build-outcomes__segment"
                        data-outcome={outcome}
                        style={{ flexGrow: count }}
                        to={outcomeLink(link, week.interval, outcome)}
                        aria-label={label}
                        title={label}
                      >
                        <span aria-hidden="true">
                          {outcomeMarks[outcome]}{' '}
                          {mode === 'count'
                            ? buildCount.format(count)
                            : buildShare.format(count / week.total)}
                        </span>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
            <strong>
              <span className="cp-build-outcomes__sr-only">Всего сборок: </span>
              {buildCount.format(week.total)}
            </strong>
          </li>
        ))}
      </ol>
    </figure>
  )
}

function OutcomeTable({
  weeks,
  link,
  mode,
}: {
  weeks: OutcomeWeek[]
  link: ScopeLink
  mode: BuildChartMode
}) {
  const caption =
    mode === 'count'
      ? 'Число сборок по неделям, UTC'
      : 'Доля сборок по неделям, UTC'
  const maximum = Math.max(
    1,
    ...weeks.flatMap((week) =>
      buildOutcomes.map((outcome) => week.counts[outcome] ?? 0),
    ),
  )
  return (
    <HistoryDisclosure
      disclosureId="build-outcomes-table"
      className="cp-build-outcomes__details"
    >
      <summary>Таблица по неделям</summary>
      <DataTable label={caption} className="cp-build-outcomes__table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Неделя</th>
            {buildOutcomes.map((outcome) => (
              <th scope="col" key={outcome}>
                {pipelineCompletionLabels[outcome]}
              </th>
            ))}
            <th scope="col">Всего</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.interval.from}>
              <th scope="row">
                {week.label}
                {week.partial && <small>Неполная неделя</small>}
              </th>
              {buildOutcomes.map((outcome) => {
                const count = week.counts[outcome] ?? 0
                const value =
                  mode === 'count'
                    ? buildCount.format(count)
                    : week.total === 0
                      ? '—'
                      : buildShare.format(count / week.total)
                return (
                  <td
                    key={outcome}
                    data-outcome={outcome}
                    data-empty={week.total === 0}
                    style={
                      count > 0
                        ? {
                            backgroundColor:
                              'color-mix(in srgb, var(--outcome-fill) ' +
                              String(
                                10 +
                                  (25 * count) /
                                    (mode === 'count' ? maximum : week.total),
                              ) +
                              '%, var(--g-color-base-background))',
                          }
                        : {}
                    }
                  >
                    {count > 0 ? (
                      <Link
                        to={outcomeLink(link, week.interval, outcome)}
                        aria-label={weekOutcomeLabel(week, outcome, count)}
                      >
                        {value}
                      </Link>
                    ) : (
                      value
                    )}
                  </td>
                )
              })}
              <td>{buildCount.format(week.total)}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </HistoryDisclosure>
  )
}

function RunOutcomes({
  data,
  link,
  period,
}: {
  data: ProjectTimelinePageData
  link: ScopeLink
  period: BuildPeriod
}) {
  const [search, setSearch] = useSearchParams()
  const mode: BuildChartMode =
    search.get('build_mode') === 'share' ? 'share' : 'count'
  function setMode(value: BuildChartMode) {
    const next = new URLSearchParams(search)
    if (value === 'share') next.set('build_mode', value)
    else next.delete('build_mode')
    setSearch(next, { replace: true, preventScrollReset: true })
  }
  const bins = data.activity
  if (!bins?.every((w) => w.finished_runs !== undefined)) {
    return (
      <section
        className="cp-ops__panel"
        aria-labelledby="build-outcomes-heading"
      >
        <h2 id="build-outcomes-heading">Исходы сборок за период</h2>
        <EmptyState title="Источник пока не передал недельную разбивку завершённых сборок." />
      </section>
    )
  }
  const weeks = outcomeWeeks(bins, period)
  const finished = weeks.some((week) => week.total > 0)
  return (
    <section
      className="cp-ops__panel cp-build-outcomes"
      aria-labelledby="build-outcomes-heading"
    >
      <h2 id="build-outcomes-heading">Исходы сборок за период</h2>
      <p>По времени завершения сборки, недели с понедельника, UTC.</p>
      {finished ? (
        <dl className="cp-ops__facts">
          {buildOutcomes.map((outcome) => {
            const label = pipelineCompletionLabels[outcome]
            const count = weeks.reduce(
              (sum, week) => sum + (week.counts[outcome] ?? 0),
              0,
            )
            return (
              <div key={outcome}>
                <dt>{label}</dt>
                <dd>
                  {count > 0 ? (
                    <Link
                      aria-label={`${label}: ${String(count)}`}
                      to={outcomeLink(link, period, outcome)}
                    >
                      {count.toLocaleString('ru-RU')}
                    </Link>
                  ) : (
                    0
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      ) : (
        <p>
          За выбранный период не получено событий завершения доступных запусков
          CI.
        </p>
      )}
      <div
        className="cp-ops__series"
        role="group"
        aria-label="Режим графика исходов"
      >
        <Button
          view="outlined"
          size="m"
          type="button"
          selected={mode === 'count'}
          onClick={() => {
            setMode('count')
          }}
        >
          Количество
        </Button>
        <Button
          view="outlined"
          size="m"
          type="button"
          selected={mode === 'share'}
          onClick={() => {
            setMode('share')
          }}
        >
          Доля
        </Button>
      </div>
      <ul
        className="cp-build-outcomes__legend"
        role="list"
        aria-label="Легенда исходов"
      >
        {buildOutcomes.map((outcome) => (
          <li key={outcome}>
            <span data-outcome={outcome} aria-hidden="true">
              {outcomeMarks[outcome]}
            </span>
            {pipelineCompletionLabels[outcome]}
          </li>
        ))}
      </ul>
      <OutcomeChart weeks={weeks} link={link} mode={mode} />
      {mode === 'share' && weeks.some((week) => week.total === 0) && (
        <p className="cp-ops__note">
          Для недель без сборок доля не определяется.
        </p>
      )}
      <OutcomeTable weeks={weeks} link={link} mode={mode} />
      {data.latest_failed_pipeline && (
        <Link
          className="cp-ops__more"
          to={link(
            generatePath(routePaths.pipeline, {
              pipelineId: data.latest_failed_pipeline.id,
            }),
          )}
        >
          Разобрать последнюю неудачную сборку{' '}
          {data.latest_failed_pipeline.display_key} →
        </Link>
      )}
    </section>
  )
}

function PipelineCard({
  api,
  id,
  label,
  link,
}: {
  api: ApiClient
  id: string
  label: string
  link: ScopeLink
}) {
  const query = useQuery(getPipeline(api, id))
  const p = query.isError ? undefined : query.data
  return (
    <section className="cp-ops__panel">
      <h2>Последний запуск CI</h2>
      <Link
        className="cp-ops__headline"
        to={link(generatePath(routePaths.pipeline, { pipelineId: id }))}
      >
        Сборка {label} →
      </Link>
      {p ? (
        <>
          <p>
            {contractLabel(contractLabels.ciOutcome, p.outcome)} · {p.ref_name}
            {p.finished_at && ' · ' + shortDate(p.finished_at)}
          </p>
          <details>
            <summary>Проверки запуска</summary>
            <PipelineMeasures pipeline={p} />
            {p.reports.some(
              (report) =>
                report.analysis_kind === 'junit' &&
                (report.state === 'received' || report.state === 'partial'),
            ) && (
              <Link
                className="cp-ops__more"
                to={{
                  ...link(
                    generatePath(routePaths.pipeline, { pipelineId: id }),
                  ),
                  hash: '#test-executions',
                }}
              >
                Посмотреть результаты отдельных тестов →
              </Link>
            )}
          </details>
        </>
      ) : (
        <p role="status">
          {query.isError
            ? 'Не удалось прочитать результаты запуска.'
            : 'Загружаем результаты запуска…'}
        </p>
      )}
    </section>
  )
}

export function ProjectActivity({
  api,
  project,
  link,
  canReadCI,
  actions,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
  canReadCI: boolean
  actions?: readonly string[]
}) {
  const [weeks, setWeeks] = useState(8)
  const period = activityPeriod(weeks, new Date().toISOString().slice(0, 10))
  const query = useQuery(
    listProjectTimeline(api, project, { ...period, limit: 1, activity: true }),
  )
  const data = query.isError ? undefined : query.data
  const last = data?.latest_pipeline
  return (
    <>
      {canReadCI &&
        (last ? (
          <PipelineCard
            api={api}
            id={last.id}
            label={last.display_key ?? last.title ?? 'проекта'}
            link={link}
          />
        ) : (
          <section className="cp-ops__panel">
            <h2>Последний запуск CI</h2>
            {query.isPending ? (
              <p role="status">Загружаем запуски…</p>
            ) : (
              <EmptyState
                title={
                  data
                    ? 'В доступной истории за период запусков нет.'
                    : 'Запуски за период недоступны.'
                }
              />
            )}
          </section>
        ))}
      <section id="project-activity" className="cp-ops__panel cp-ops__activity">
        <header>
          <div>
            <h2>Активность проекта</h2>
            <p>
              {shortDate(period.from)} –{' '}
              {shortDate(new Date(Date.parse(period.to) - 1).toISOString())}
            </p>
          </div>
          <SingleSelect
            width="auto"
            aria-label="Период активности"
            value={weeks}
            onValueChange={(value) => {
              setWeeks(Number(value))
            }}
            options={[
              { value: 4, content: '4 недели' },
              { value: 8, content: '8 недель' },
              { value: 12, content: '12 недель' },
            ]}
          />
        </header>
        {data?.activity ? (
          <ActivityChart
            weeks={data.activity}
            period={period}
            link={link}
            {...(actions ? { actions } : {})}
          />
        ) : (
          <p role="status">
            {query.isPending
              ? 'Загружаем события проекта…'
              : 'Не удалось получить динамику за этот период.'}
          </p>
        )}
        {data &&
          (data.access_limited ||
            data.sources?.some(
              (s) =>
                s.completeness !== 'complete' ||
                (s.history_from &&
                  Date.parse(s.history_from) > Date.parse(period.from)),
            )) && (
            <p className="cp-ops__scope">
              В график вошли события из доступной истории источников.
            </p>
          )}
      </section>
      <ProjectHistory
        api={api}
        project={project}
        link={link}
        actions={
          actions ??
          activitySeries
            .filter(({ key }) => key !== 'ci' || canReadCI)
            .map(({ action }) => action)
        }
      />
      {data && canReadCI && (
        <RunOutcomes data={data} link={link} period={period} />
      )}
    </>
  )
}
