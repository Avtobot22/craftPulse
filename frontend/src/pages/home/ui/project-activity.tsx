import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleQuestion,
  Minus,
  SquareFill,
  Xmark,
} from '@gravity-ui/icons'
import { Button, Icon, SegmentedRadioGroup } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { useState } from 'react'
import { Link, generatePath, useSearchParams } from 'react-router'
import { CheckReportState, CIOutcome } from '@/entities/check-report'
import { getPipeline, listProjectTimeline } from '@/shared/api'
import type { ApiClient, ProjectTimelinePageData } from '@/shared/api'
import {
  contractLabel,
  pipelineCompletionLabels,
  routePaths,
  technicalLabels,
} from '@/shared/config'
import {
  FactList,
  DataTable,
  SingleSelect,
  EmptyState,
  HistoryDisclosure,
} from '@/shared/ui'
import { PipelineMeasures } from './pipeline-measures'
import { activityPeriod, shortDate, weekMs } from '../model/operations'
import type { ScopeLink } from '../model/operations'
import './build-outcomes.css'
import './weekly-activity.css'
import {
  activityCheckUnavailable,
  activitySeries,
  ProjectHistory,
} from './project-history'

const weeklyCount = new Intl.NumberFormat('ru-RU', { useGrouping: 'always' })

function ActivityChart({
  data,
  weeks,
  period,
  link,
  actions,
}: {
  data: ProjectTimelinePageData
  weeks: NonNullable<ProjectTimelinePageData['activity']>
  period: BuildPeriod
  link: ScopeLink
  actions?: readonly string[]
}) {
  const visual = useVisualMode()
  const [distinct, setDistinct] = useState(false)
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
  const unavailable = activityCheckUnavailable(data, picked.key)
  const canCompare =
    visual &&
    !unavailable &&
    picked.key === 'tasks' &&
    weeks.some((w) => w.distinct_tasks !== undefined)
  const measure = canCompare && distinct ? 'distinct_tasks' : picked.key
  const max = Math.max(1, ...weeks.map((w) => w[measure] ?? 0))
  const last = weeks.at(-1)
  const partial =
    last && Date.parse(last.start) + weekMs > Date.parse(period.to)
  const series = (
    <div className="cp-ops__series" role="group" aria-label="Вид событий">
      {kinds.map((k) => {
        const label = (
          <>
            {k.label}{' '}
            <b>
              {activityCheckUnavailable(data, k.key)
                ? '—'
                : weeks
                    .reduce((n, w) => n + w[k.key], 0)
                    .toLocaleString('ru-RU')}
            </b>
          </>
        )
        const choose = () => {
          setSelection(k)
        }
        return visual ? (
          <button
            type="button"
            key={k.key}
            aria-pressed={picked.key === k.key}
            onClick={choose}
          >
            {label}
          </button>
        ) : (
          <Button
            view="outlined"
            size="m"
            type="button"
            key={k.key}
            selected={picked.key === k.key}
            onClick={choose}
          >
            {label}
          </Button>
        )
      })}
    </div>
  )
  return (
    <>
      {visual ? (
        <div className="cp-weekly__controls">
          {series}
          {canCompare && (
            <SegmentedRadioGroup
              aria-label="Показатель за неделю"
              value={distinct ? 'unique' : 'events'}
              options={[
                { value: 'events', content: 'События' },
                { value: 'unique', content: 'Уникальные задачи' },
              ]}
              onUpdate={(value) => {
                setDistinct(value === 'unique')
              }}
            />
          )}
        </div>
      ) : (
        series
      )}
      {unavailable ? (
        <p role="status">
          Не удалось проверить доступ к источнику. Итог за период недоступен.
        </p>
      ) : (
        <>
          {visual && !weeks.length ? (
            <EmptyState title="Нет данных по неделям." />
          ) : (
            <div
              className={visual ? 'cp-weekly__plot' : 'cp-ops__plot'}
              data-dense={visual && weeks.length > 8}
              role="group"
              aria-label={
                (measure === 'distinct_tasks'
                  ? 'Уникальные задачи'
                  : picked.label) + ' по неделям'
              }
            >
              {weeks.map((w) => {
                const to = new Date(
                  Math.min(Date.parse(w.start) + weekMs, Date.parse(period.to)),
                ).toISOString()
                const weekLabel =
                  shortDate(w.start) +
                  ' – ' +
                  shortDate(new Date(Date.parse(to) - 1).toISOString())
                const value = w[measure]
                const ratio = value === undefined ? undefined : value / max
                const countLabel =
                  'Событий ' +
                  String(w[picked.key]) +
                  (picked.key === 'tasks' && w.distinct_tasks !== undefined
                    ? ', задач ' + String(w.distinct_tasks)
                    : measure === 'distinct_tasks'
                      ? ', число задач неизвестно'
                      : '')
                return (
                  <Link
                    key={w.start}
                    aria-label={
                      weekLabel +
                      ', ' +
                      picked.label +
                      ', ' +
                      countLabel.toLowerCase()
                    }
                    title={weekLabel + ', ' + countLabel}
                    to={link(routePaths.projectTimeline, {
                      from: w.start,
                      to,
                      object_kind: picked.filter,
                    })}
                  >
                    {visual ? (
                      <>
                        <span className="cp-weekly__date">
                          {shortDate(w.start)}
                        </span>
                        <span className="cp-weekly__track" aria-hidden="true">
                          {ratio !== undefined && (
                            <i
                              style={
                                {
                                  '--cp-week-size': String(ratio * 100) + '%',
                                } as React.CSSProperties
                              }
                            />
                          )}
                          <b>
                            {value === undefined
                              ? '—'
                              : weeklyCount.format(value)}
                          </b>
                        </span>
                      </>
                    ) : (
                      <>
                        <div className="cp-ops__track">
                          <b>{w[picked.key]}</b>
                          <span
                            style={{
                              height: String((w[picked.key] / max) * 78) + '%',
                            }}
                          />
                        </div>
                        <small>{shortDate(w.start)}</small>
                        {picked.key === 'tasks' &&
                          w.distinct_tasks !== undefined && (
                            <small>Задач {w.distinct_tasks}</small>
                          )}
                      </>
                    )}
                  </Link>
                )
              })}
            </div>
          )}
          {picked.key === 'documents' && (
            <p className="cp-ops__note">
              Здесь учитываются версии с известным временем изменения. Доступные
              файлы и страницы Confluence перечислены в документах проекта.
            </p>
          )}
          <p className="cp-ops__note">
            {visual ? (
              <>
                {measure === 'distinct_tasks' &&
                  'Каждая задача учитывается один раз за неделю. '}
                Недели с понедельника, UTC.{' '}
                {partial && 'Последняя неделя неполная. '}Выберите неделю, чтобы
                открыть события.
              </>
            ) : (
              <>
                Число событий за неделю с понедельника, UTC. Выберите столбец,
                чтобы открыть записи за эти даты.
              </>
            )}
          </p>
        </>
      )}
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
const legendIcons = {
  success: Check,
  failed: Xmark,
  canceled: SquareFill,
  skipped: Minus,
  unknown: CircleQuestion,
} satisfies Record<BuildOutcome, typeof Check>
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

function OutcomeKey({ outcome }: { outcome: BuildOutcome }) {
  return (
    <span
      className="cp-build-outcomes__key"
      data-outcome={outcome}
      aria-hidden="true"
    >
      <Icon data={legendIcons[outcome]} size={14} />
    </span>
  )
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
  const visual = useVisualMode()
  const [expanded, expand] = useState<string>()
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
              {visual && week.total > 0 ? (
                <button
                  type="button"
                  className="cp-build-outcomes__toggle"
                  aria-expanded={expanded === week.interval.from}
                  onClick={() => {
                    expand(
                      expanded === week.interval.from
                        ? undefined
                        : week.interval.from,
                    )
                  }}
                >
                  <Icon
                    data={
                      expanded === week.interval.from
                        ? ChevronDown
                        : ChevronRight
                    }
                    size={14}
                  />
                  {week.label}
                </button>
              ) : (
                <span>{week.label}</span>
              )}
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
                    const value =
                      mode === 'count'
                        ? buildCount.format(count)
                        : buildShare.format(count / week.total)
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
                        {visual ? (
                          <span
                            className="cp-build-outcomes__inside"
                            aria-hidden="true"
                          >
                            <Icon data={legendIcons[outcome]} size={14} />
                            <b>{value}</b>
                          </span>
                        ) : (
                          <span aria-hidden="true">
                            {outcomeMarks[outcome]} {value}
                          </span>
                        )}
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
            {visual && expanded === week.interval.from && (
              <div
                className="cp-build-outcomes__breakdown"
                role="group"
                aria-label={'Исходы за ' + week.label}
              >
                {buildOutcomes.map((outcome) => {
                  const count = week.counts[outcome]
                  if (!count) return null
                  return (
                    <Link
                      key={outcome}
                      to={outcomeLink(link, week.interval, outcome)}
                    >
                      <OutcomeKey outcome={outcome} />
                      {pipelineCompletionLabels[outcome]}{' '}
                      <b>{buildCount.format(count)}</b> ·{' '}
                      {buildShare.format(count / week.total)}
                    </Link>
                  )
                })}
              </div>
            )}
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
  const visual = useVisualMode()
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
      data-visual={visual}
      aria-labelledby="build-outcomes-heading"
    >
      <h2 id="build-outcomes-heading">Исходы сборок за период</h2>
      <p>По времени завершения сборки, недели с понедельника, UTC.</p>
      {finished ? (
        <FactList classicClassName="cp-ops__facts">
          {buildOutcomes.map((outcome) => {
            const label = pipelineCompletionLabels[outcome]
            const count = weeks.reduce(
              (sum, week) => sum + (week.counts[outcome] ?? 0),
              0,
            )
            return (
              <div key={outcome}>
                <dt>
                  {visual && <OutcomeKey outcome={outcome} />}
                  {label}
                </dt>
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
        </FactList>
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
      {(!visual || !finished) && (
        <ul
          className="cp-build-outcomes__legend"
          role="list"
          aria-label="Легенда исходов"
        >
          {buildOutcomes.map((outcome) => (
            <li key={outcome}>
              <span data-outcome={outcome} aria-hidden="true">
                <Icon data={legendIcons[outcome]} size={14} />
              </span>
              <span>{pipelineCompletionLabels[outcome]}</span>
            </li>
          ))}
        </ul>
      )}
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
  const pipeline = query.isError ? undefined : query.data
  const to = link(generatePath(routePaths.pipeline, { pipelineId: id }))
  const hasTests =
    pipeline !== undefined &&
    (pipeline.tests.passed !== null ||
      pipeline.tests.failed !== null ||
      (pipeline.tests.error ?? 0) > 0 ||
      (pipeline.tests.skipped ?? 0) > 0)
  const hasCoverage = [
    pipeline?.coverage?.line,
    pipeline?.coverage?.branch,
  ].some((value) => value?.numerator != null && value.denominator != null)
  const hasJUnit = pipeline?.reports.some(
    ({ analysis_kind, state }) =>
      analysis_kind === 'junit' &&
      (state === 'received' || state === 'partial'),
  )

  return (
    <section
      className="cp-ops__panel cp-ops__wide cp-ops__latest-ci"
      aria-labelledby="latest-ci-title"
    >
      <header className="cp-ops__latest-ci-header">
        <h2 id="latest-ci-title">Последний запуск CI</h2>
        {pipeline && <CIOutcome outcome={pipeline.outcome} />}
      </header>
      <div className="cp-ops__latest-ci-run">
        <Link
          className="cp-ops__latest-ci-link"
          to={to}
          aria-label={'Открыть сборку ' + label}
        >
          {label} →
        </Link>
        {pipeline && (
          <small className="cp-ops__latest-ci-meta">
            {pipeline.ref_name}
            {pipeline.finished_at && (
              <>
                {', '}
                <time dateTime={pipeline.finished_at}>
                  {shortDate(pipeline.finished_at)}
                </time>
              </>
            )}
          </small>
        )}
      </div>
      {pipeline ? (
        <>
          {(pipeline.reports.length > 0 || hasTests || hasCoverage) && (
            <HistoryDisclosure disclosureId={`latest-ci-${id}`}>
              <summary>Проверки запуска</summary>
              {pipeline.reports.length > 0 && (
                <ul aria-label="Статусы отчётов">
                  {pipeline.reports.map(({ analysis_kind, state }) => (
                    <li key={analysis_kind}>
                      <span>
                        {contractLabel(
                          technicalLabels.analysisKind,
                          analysis_kind,
                        )}
                      </span>
                      <CheckReportState state={state} />
                    </li>
                  ))}
                </ul>
              )}
              {(hasTests || hasCoverage) && (
                <PipelineMeasures pipeline={pipeline} />
              )}
              {hasJUnit && (
                <Link
                  className="cp-ops__more"
                  to={{ ...to, hash: '#test-executions' }}
                >
                  Посмотреть результаты отдельных тестов →
                </Link>
              )}
            </HistoryDisclosure>
          )}
        </>
      ) : (
        <small role="status">
          {query.isError
            ? 'Результаты запуска недоступны.'
            : 'Загружаем результаты запуска…'}
        </small>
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
          <section
            className="cp-ops__panel cp-ops__wide cp-ops__latest-ci"
            aria-labelledby="latest-ci-title"
          >
            <h2 id="latest-ci-title">Последний запуск CI</h2>
            <small role="status">
              {query.isPending
                ? 'Загружаем запуски…'
                : data
                  ? 'За период нет доступных запусков.'
                  : 'Запуски за период недоступны.'}
            </small>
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
            data={data}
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
              Показана загруженная доступная история. При дозагрузке событий
              итоги за прошлые недели могут увеличиться.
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
