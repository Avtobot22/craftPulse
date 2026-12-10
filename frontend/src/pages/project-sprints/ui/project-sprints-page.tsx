import { Calendar } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useOutletContext, useSearchParams } from 'react-router'
import { lazy, Suspense } from 'react'
import { routePaths } from '@/shared/config'
import { projectSprints } from '@/shared/api'
import type { ApiClient, SprintRow, Team } from '@/shared/api'
import {
  cohorts,
  coverageReason,
  percent,
  Scorecard,
  SprintEvidence,
  when,
} from './sprint-evidence'
import type { Cohort } from './sprint-evidence'
import { EpicContributions } from './epic-contributions'
import './sprints.css'
import {
  DataTable,
  EmptyState,
  PageHeading,
  SectionNavigation,
  SingleSelect,
} from '@/shared/ui'

const ProjectPlanning = lazy(async () => ({
  default: (await import('@/features/project-planning')).ProjectPlanning,
}))

function periodOf(s?: SprintRow) {
  return s?.start && s.end && Date.parse(s.start) < Date.parse(s.end)
    ? { from: s.start, to: s.end }
    : null
}
function calendars(sprints: SprintRow[]) {
  const boards = new Map<string, SprintRow[]>()
  for (const row of sprints) {
    if (!periodOf(row)) continue
    const key = JSON.stringify([row.instance, row.board])
    const rows = boards.get(key) ?? []
    rows.push(row)
    boards.set(key, rows)
  }
  // Prefer the board covering the most cycles. For ties use the earlier planned
  // boundaries, then the stable source identity. The manager can pick another board.
  const signature = (rows: SprintRow[]) =>
    rows
      .map((s) => s.start)
      .sort()
      .join(',')
  return [...boards].sort(
    ([key, a], [other, b]) =>
      b.length - a.length ||
      signature(a).localeCompare(signature(b)) ||
      key.localeCompare(other),
  )
}
function sameTime(a: string, b: string) {
  return Date.parse(a) === Date.parse(b)
}
function periodName(from: string, to: string) {
  return (
    when(from, 'UTC', true) +
    ' – ' +
    when(to, 'UTC', true) +
    ' ' +
    String(new Date(to).getUTCFullYear())
  )
}
function SprintMatrix({
  rows,
  calendar,
  selected,
  pick,
}: {
  rows: SprintRow[]
  calendar: SprintRow[]
  selected: string
  pick: (sprint: SprintRow) => void
}) {
  const columns = new Map<string, { anchor: SprintRow; rows: SprintRow[] }>()
  const teamNames = new Map<string, string>()
  const anchors = calendar.map((anchor) => ({
    anchor,
    start: Date.parse(anchor.start ?? ''),
    end: Date.parse(anchor.end ?? ''),
  }))
  const teamKey = (row: SprintRow) => row.team ?? ''
  for (const row of rows) {
    const start = Date.parse(row.start ?? '')
    const end = Date.parse(row.end ?? '')
    const midpoint = start + (end - start) / 2
    const anchor =
      anchors.find(({ anchor }) => anchor.id === row.id) ??
      anchors.find((slot) => midpoint >= slot.start && midpoint < slot.end)
    const key = anchor?.anchor.id ?? row.id
    const column = columns.get(key) ?? {
      anchor: anchor?.anchor ?? row,
      rows: [],
    }
    column.rows.push(row)
    columns.set(key, column)
    teamNames.set(teamKey(row), row.teamName ?? 'Команда не указана')
  }
  const slots = [...columns.values()].sort(
    (a, b) =>
      (a.anchor.start ?? '').localeCompare(b.anchor.start ?? '') ||
      a.anchor.name.localeCompare(b.anchor.name),
  )

  return (
    <DataTable
      label="Выполнение исходного плана"
      bounded
      className="cp-sprints__matrix"
    >
      <caption>
        Готово из исходного плана / задач в плане. Спринты сопоставлены по
        середине планового периода.
      </caption>
      <thead>
        <tr>
          <th scope="col">Команда</th>
          {slots.map(({ anchor }) => (
            <th scope="col" key={anchor.id}>
              {anchor.name}
              {anchor.start && <small>{when(anchor.start, 'UTC', true)}</small>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...teamNames].map(([team, name]) => (
          <tr key={team}>
            <th scope="row">{name}</th>
            {slots.map(({ anchor, rows: candidates }) => (
              <td key={anchor.id}>
                {candidates.some((row) => teamKey(row) === team) ? (
                  candidates
                    .filter((row) => teamKey(row) === team)
                    .map((row) => {
                      const { ratio, planned, completed } = row.metrics
                      const counted = planned !== null && completed !== null
                      const details = [
                        name,
                        row.name,
                        counted
                          ? String(completed) + ' / ' + String(planned)
                          : 'Нет данных',
                        coverageReason(row.reason),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return (
                        <button
                          type="button"
                          key={row.id}
                          className="cp-sprints__matrix-cell"
                          aria-label={details}
                          aria-pressed={selected === row.id}
                          data-empty={ratio === null}
                          style={
                            ratio === null
                              ? {}
                              : {
                                  backgroundColor:
                                    'color-mix(in srgb, var(--g-color-base-positive-medium) ' +
                                    String(
                                      Math.max(8, Math.min(1, ratio) * 70),
                                    ) +
                                    '%, var(--g-color-base-generic))',
                                }
                          }
                          onClick={() => {
                            pick(row)
                          }}
                        >
                          <strong>
                            {counted
                              ? String(completed) + ' / ' + String(planned)
                              : 'Нет данных'}
                          </strong>
                          {ratio !== null && <small>{percent(ratio)}</small>}
                          {ratio === null && planned === 0 && (
                            <small>План пуст</small>
                          )}
                          {row.resultKind === 'forecast' && (
                            <small>Прогноз</small>
                          )}
                          {candidates.length > 1 && <small>{row.name}</small>}
                        </button>
                      )
                    })
                ) : (
                  <span className="cp-sprints__matrix-cell" data-empty="true">
                    Нет данных
                  </span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

function Report({
  api,
  project,
  receipts,
}: {
  api: ApiClient
  project: Team
  receipts: boolean
}) {
  const [params, setParams] = useSearchParams()
  const index = useQuery(projectSprints(api, project.id, {}))
  const all =
    index.isFetchedAfterMount && !index.isError ? (index.data?.data ?? []) : []
  const ordered = [...all].sort(
    (a, b) =>
      (b.start ?? '').localeCompare(a.start ?? '') ||
      a.name.localeCompare(b.name),
  )
  const teams = new Map<string, string>()
  for (const s of ordered)
    if (s.team && s.teamName) teams.set(s.team, s.teamName)
  const team = params.get('sprint_team') ?? ''
  const sprints = ordered.filter((s) => !team || s.team === team)
  const boards = calendars(ordered)
  const calendar =
    boards.find(([id]) => id === params.get('calendar')) ?? boards[0]
  const calendarRows = calendar?.[1] ?? []
  const periods = new Map<string, { from: string; to: string }>()
  for (const sprint of calendarRows) {
    const p = periodOf(sprint)
    if (p)
      periods.set(
        new Date(p.from).toISOString() + '/' + new Date(p.to).toISOString(),
        p,
      )
  }
  const available = [...periods.values()]
  if (available.length > 1) {
    const from = new Date(
      Math.min(...available.map((p) => Date.parse(p.from))),
    ).toISOString()
    const to = new Date(
      Math.max(...available.map((p) => Date.parse(p.to))),
    ).toISOString()
    periods.set('all', { from, to })
  }
  const exact = params.get('sprint_id') ?? ''
  const from = params.get('from') ?? '',
    to = params.get('to') ?? ''
  const valid =
    Number.isFinite(Date.parse(from)) && Date.parse(from) < Date.parse(to)
  const defaultPeriod = periodOf(
    calendarRows.find((s) => s.state !== 'future') ?? calendarRows[0],
  )
  const filters: Record<string, string> = {}
  if (exact) filters.sprint_id = exact
  if (valid) {
    filters.from = from
    filters.to = to
    if (!exact) filters.alignment = 'planned_midpoint'
  }
  if (team) filters.team_id = team
  const result = useQuery(
    projectSprints(api, project.id, filters, Boolean(valid || exact)),
  )
  const data =
    result.isFetchedAfterMount && !result.isError ? result.data : undefined
  const cohortValue = params.get('cohort') ?? 'all'
  const cohort: Cohort = Object.hasOwn(cohorts, cohortValue)
    ? (cohortValue as Cohort)
    : 'all'
  const exclude = new Set<string>()
  if (cohort === 'remaining' || cohort === 'extra') {
    for (const board of data?.data ?? [])
      for (const task of board.tasks)
        if (
          task.planned &&
          (cohort === 'extra' || task.outcome === 'completed')
        )
          exclude.add(task.id)
  }
  function updated(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }
  const apply = (changes: Record<string, string>) => {
    setParams(updated(changes))
  }
  if (!from && !to && !exact && defaultPeriod)
    return (
      <Navigate
        replace
        to={{
          search: updated(defaultPeriod).toString(),
        }}
      />
    )
  const selectedPeriod = [...periods].find(
    ([, p]) => sameTime(p.from, from) && sameTime(p.to, to),
  )?.[0]
  return (
    <>
      <section
        className="cp-filter-panel cp-sprints__filters"
        aria-label="Период спринтов"
      >
        <label>
          Команда спринта
          <SingleSelect
            value={team}
            onValueChange={(value) => {
              apply({ sprint_team: value, sprint_id: '', cohort: '' })
            }}
            options={[
              { value: '', content: 'Весь проект' },
              ...[...teams].map(([id, name]) => ({ value: id, content: name })),
            ]}
          />
        </label>
        {boards.length > 1 && (
          <label>
            Календарь доски
            <SingleSelect
              value={calendar?.[0] ?? ''}
              onValueChange={(value) => {
                apply({
                  calendar: value,
                  from: '',
                  to: '',
                  sprint_id: '',
                  cohort: '',
                })
              }}
              options={boards.map(([id, [row]]) => ({
                value: id,
                content: row?.teamName
                  ? `${row.teamName} (${row.board})`
                  : (row?.board ?? ''),
              }))}
            />
          </label>
        )}
        <label>
          Интервал проекта (UTC)
          <SingleSelect
            value={selectedPeriod ?? ''}
            onValueChange={(value) => {
              const p = periods.get(value)
              if (p) apply({ ...p, sprint_id: '', cohort: '' })
            }}
            options={[
              {
                value: '',
                content: valid ? periodName(from, to) : 'Выберите интервал',
                disabled: true,
              },
              ...[...periods].map(([key, p]) => ({
                value: key,
                content:
                  key === 'all'
                    ? 'Весь период (' + periodName(p.from, p.to) + ')'
                    : periodName(p.from, p.to),
              })),
            ]}
          />
        </label>
        <label>
          Спринт доски
          <SingleSelect
            value={exact}
            onValueChange={(value) => {
              const s = sprints.find((row) => row.id === value)
              apply({
                ...(s && periodOf(s)),
                sprint_id: value,
                cohort: '',
              })
            }}
            options={[
              { value: '', content: 'Все спринты интервала' },
              ...sprints.map((s) => ({
                value: s.id,
                content: `${s.name} (${s.teamName ?? s.board})`,
              })),
            ]}
          />
        </label>
        {calendar && !exact && (
          <p className="cp-sprints__calendar">
            Интервалы по календарю доски {calendarRows[0]?.board}. Спринт
            относится к интервалу по середине срока между стартом и плановым
            концом.
          </p>
        )}
      </section>
      {index.isError && (
        <p role="alert">
          Не удалось загрузить доступные спринты.{' '}
          <Button view="outlined" size="m" onClick={() => void index.refetch()}>
            Повторить
          </Button>
        </p>
      )}
      {index.isPending && <p role="status">Загружаем спринты…</p>}
      {index.data && !all.length && !index.isFetching && (
        <EmptyState
          reason="history"
          title="Для проекта нет доступной истории спринтов."
        />
      )}
      {(index.data?.limited === true || data?.limited === true) && (
        <p role="status">Показаны данные доступных источников.</p>
      )}
      {(from || to) && !valid && (
        <p role="alert">
          Проверьте границы интервала в адресе или выберите интервал из списка.
        </p>
      )}
      {(valid || exact) && result.isError && (
        <p role="alert">
          Не удалось загрузить расчёт.{' '}
          <Button
            view="outlined"
            size="m"
            onClick={() => void result.refetch()}
          >
            Повторить
          </Button>
        </p>
      )}
      {(valid || exact) && result.isPending && (
        <p role="status">Рассчитываем план…</p>
      )}
      {data && (
        <>
          <section className="cp-surface cp-sprints__panel">
            <h2>
              {exact ? 'Результат спринта' : 'Результат за выбранные спринты'}
            </h2>
            <p>
              Уникальные задачи по исходным планам. Закрытые спринты учитываются
              на момент закрытия, активные показывают прогноз.
            </p>
            {data.project.coverage !== 'complete' && (
              <p role="status">
                Покрытие ограничено. {coverageReason(data.project.reason)}
              </p>
            )}
            <Scorecard
              summary={data.project}
              selected={cohort}
              select={(key) => {
                apply({ cohort: key === cohort ? '' : key })
              }}
            />
            {!data.data.length && (
              <EmptyState title="В этом интервале нет доступных спринтов для выбранной команды." />
            )}
          </section>
        </>
      )}
      {sprints.length > 0 && (
        <section className="cp-surface cp-sprints__panel">
          <h2>Выполнение исходного плана по спринтам</h2>
          <SprintMatrix
            rows={sprints}
            calendar={calendarRows}
            selected={exact}
            pick={(row) => {
              apply({
                from: '',
                to: '',
                ...periodOf(row),
                sprint_id: row.id,
                cohort: '',
              })
            }}
          />
        </section>
      )}
      {data && (
        <>
          <EpicContributions sprints={data.data} project={project.id} />
          {data.data.map((sprint) => (
            <SprintEvidence
              key={sprint.id}
              sprint={sprint}
              project={project.id}
              cohort={cohort}
              receipts={receipts}
              exclude={exclude}
            />
          ))}
        </>
      )}
    </>
  )
}
export function ProjectSprintsPage({ api }: { api: ApiClient }) {
  const { project, actions } = useOutletContext<{
    project?: Team
    actions: string[]
  }>()
  const [params] = useSearchParams()
  const mode = params.get('work')
  const sprintId = params.get('sprint_id')
  function section(work: string) {
    const next = new URLSearchParams(params)
    if (work) next.set('work', work)
    else next.delete('work')
    return { search: next.toString() }
  }
  return (
    <section className="cp-sprints">
      <PageHeading
        title="Спринты проекта"
        icon={Calendar}
        id="project-sprints-heading"
        description="Планы спринтов, изменения состава задач и результаты."
        footer={
          project && (
            <SectionNavigation
              label="Работа со спринтом"
              items={[
                {
                  id: 'report',
                  label: 'Отчёт',
                  to: section(''),
                  current: !mode,
                },
                {
                  id: 'plans',
                  label: 'Сравнить планы',
                  to: section('plans'),
                  current: mode === 'plans',
                },
                {
                  id: 'decisions',
                  label: 'Очередь решений',
                  to: section('decisions'),
                  current: mode === 'decisions',
                },
                ...(actions.includes('mr.read')
                  ? [
                      {
                        id: 'retro',
                        label: 'Эксперименты ретро',
                        to: {
                          pathname: routePaths.mergeRequestQueue,
                          search: new URLSearchParams({
                            project_id: project.id,
                          }).toString(),
                          hash: '#retro-experiments',
                        },
                      },
                    ]
                  : []),
              ]}
            />
          )
        }
      />
      {project && (mode === 'plans' || mode === 'decisions') ? (
        <Suspense fallback={<p role="status">Загружаем варианты и решения…</p>}>
          <ProjectPlanning
            key={project.id + mode}
            api={api}
            projectId={project.id}
            mode={mode}
            {...(sprintId && mode === 'plans' ? { sprintId } : {})}
          />
        </Suspense>
      ) : project ? (
        <Report
          key={project.id}
          project={project}
          api={api}
          receipts={actions.includes('receipts.read')}
        />
      ) : (
        <EmptyState
          reason="filters"
          title="Выберите проект"
          description="Проект можно выбрать в верхней панели."
        />
      )}
    </section>
  )
}
