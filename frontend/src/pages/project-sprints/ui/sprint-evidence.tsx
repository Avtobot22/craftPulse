import { isUtcTimeZone } from '@/shared/lib/date-time'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { Button } from '@gravity-ui/uikit'
import { Link, useLocation } from 'react-router'
import type { SprintMetrics, SprintRow } from '@/shared/api'
import { adminLinks, readTaskReturnFocus } from '@/shared/config'
import {
  JournalPlot,
  FactBar,
  DataTable,
  TaskDetailLink,
  EmptyState,
  SectionTitle,
} from '@/shared/ui'
import { SprintDaily } from './sprint-daily'

const outcomes: Record<string, string> = {
  completed: 'Готова',
  unfinished: 'В работе',
  removed: 'Снята',
  cancelled: 'Отменена',
  reopened: 'Переоткрыта',
  unknown: 'Нет истории статуса',
}
const kinds: Record<string, string> = {
  added: 'Добавлена',
  removed: 'Снята',
  status: 'Смена статуса',
  estimate: 'Изменение оценки',
  observed: 'Наблюдение источника',
}
const relations: Record<string, string> = {
  task: 'Задача',
  subtask: 'Подзадача',
  epic: 'Эпик',
}
const stateNames: Record<string, string> = {
  active: 'Активен',
  closed: 'Закрыт',
  future: 'Запланирован',
}
const int = new Intl.NumberFormat('ru-RU')
export const percent = (n: number | null) =>
  n === null
    ? '—'
    : new Intl.NumberFormat('ru-RU', {
        style: 'percent',
        maximumFractionDigits: 1,
      }).format(n)
export function when(value: string | null, timezone = 'UTC', short = false) {
  if (!value) return '—'
  return new Date(value).toLocaleString('ru-RU', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    ...(!short && { year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  })
}

const coverageReasons: Record<string, string> = {
  snapshot_incomplete:
    'Обработка страниц текущего состава доски ещё продолжается.',
  no_sprints: 'В интервале нет доступных спринтов.',
  access_limited: 'Доступна только часть источников.',
  history_incomplete: 'История изменений не покрывает весь интервал.',
  plan_unconfirmed: 'Состав на момент старта не подтверждён.',
  state_unconfirmed: 'Для части задач неизвестен исход на границе.',
  task_evidence_unavailable:
    'Для части исходных событий нет доступной карточки задачи.',
  empty_plan: 'В исходном плане нет задач для расчёта доли.',
}
export function coverageReason(code: string | null) {
  return code ? (coverageReasons[code] ?? code) : ''
}

export const cohorts = {
  all: 'Все задачи',
  planned: 'Исходный план',
  completed: 'Готово из плана',
  remaining: 'Остаток плана',
  changed: 'Изменённые задачи',
  added: 'Добавлено',
  removed: 'Снято',
  extra: 'Готово сверх плана',
}
export type Cohort = keyof typeof cohorts
type SprintTask = SprintRow['tasks'][number]
export function inCohort(task: SprintTask, key: Cohort) {
  if (key === 'all') return true
  if (key === 'changed') return task.added || task.removed
  if (key === 'planned' || key === 'added' || key === 'removed')
    return task[key]
  if (key === 'completed') return task.planned && task.outcome === 'completed'
  if (key === 'remaining') return task.planned && task.outcome !== 'completed'
  return (
    !task.planned && task.added && task.inScope && task.outcome === 'completed'
  )
}

export function Scorecard({
  summary,
  select,
  selected,
}: {
  summary: SprintMetrics
  select: (cohort: Cohort) => void
  selected: Cohort
}) {
  const visual = useVisualMode()
  const count = (n: number | null) => (n === null ? '—' : int.format(n))
  const fraction = (n: number | null, ratio: number | null) =>
    count(n) + ' / ' + count(summary.planned) + ' (' + percent(ratio) + ')'
  const values = {
    planned: count(summary.planned),
    completed: fraction(summary.completed, summary.ratio),
    remaining: fraction(summary.remaining, summary.remainingRatio),
    changed: count(summary.changed),
    added: count(summary.added),
    removed: count(summary.removed),
    extra: count(summary.extra),
  }
  return (
    <div className={visual ? 'cp-fact-actions' : 'cp-sprints__metrics'}>
      {(Object.keys(values) as (keyof typeof values)[]).map((key) => (
        <Button
          view="outlined"
          size="xl"
          type="button"
          key={key}
          selected={selected === key}
          onClick={() => {
            select(key)
          }}
        >
          {cohorts[key]}
          <strong>{values[key]}</strong>
          {(key === 'completed' || key === 'remaining') && (
            <FactBar
              label={cohorts[key] + ' от исходного плана'}
              value={
                key === 'completed' ? summary.ratio : summary.remainingRatio
              }
            />
          )}
          {key === 'added' && (
            <small>Операций добавления: {count(summary.adds)}</small>
          )}
          {key === 'changed' && (
            <small>
              Всего операций:{' '}
              {summary.adds === null || summary.removals === null
                ? '—'
                : count(summary.adds + summary.removals)}
            </small>
          )}
          {key === 'removed' && (
            <small>Операций снятия: {count(summary.removals)}</small>
          )}
        </Button>
      ))}
    </div>
  )
}

function ScopeChart({ sprint }: { sprint: SprintRow }) {
  const points = sprint.points
  if (!points.length)
    return <p>Нет подтверждённых снимков состава для графика спринта.</p>
  const times = points.map((p) => Date.parse(p.at))
  const start = Math.min(...times),
    span = Math.max(...times) - start || 1
  const max = points.reduce(
    (value, p) => Math.max(value, p.scope, p.done),
    Math.max(1, sprint.metrics.planned ?? 0),
  )
  const x = (i: number) => 12 + (((times[i] ?? start) - start) / span) * 576
  const y = (n: number) => 103 - (n / max) * 92
  function line(field: 'scope' | 'done') {
    return points
      .map((point, i) =>
        i === 0
          ? `M ${String(x(i))} ${String(y(point[field]))}`
          : `H ${String(x(i))} V ${String(y(point[field]))}`,
      )
      .join(' ')
  }
  return (
    <figure className="cp-sprints__chart">
      <figcaption>Состав и готовые задачи в спринте</figcaption>
      <svg
        viewBox="0 0 600 112"
        role="img"
        aria-label="Изменение числа задач во времени. Значения доступны в таблице под графиком."
      >
        <path d="M 12 103 H 588" className="cp-sprints__axis" />
        {sprint.metrics.planned !== null && (
          <path
            d={`M 12 ${String(y(sprint.metrics.planned))} H 588`}
            className="cp-sprints__plan"
          />
        )}
        <path d={line('scope')} className="cp-sprints__scope" />
        <path d={line('done')} className="cp-sprints__done" />
      </svg>
      <div className="cp-sprints__axis-labels">
        <span>
          {when(points[0]?.at ?? null, sprint.timezone ?? 'UTC', true)}
        </span>
        <span>
          {when(points.at(-1)?.at ?? null, sprint.timezone ?? 'UTC', true)}
        </span>
      </div>
      <small>
        Сплошная линия — состав, пунктир — готовые задачи.
        {sprint.metrics.planned !== null &&
          ' Точки — исходный план (' + String(sprint.metrics.planned) + ').'}
      </small>
      <details>
        <summary>Числа по времени</summary>
        <DataTable label="Числа по времени">
          <thead>
            <tr>
              <th>Время доски</th>
              <th>В составе</th>
              <th>Готово</th>
              <th>Готово из плана</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={i}>
                <td>{when(p.at, sprint.timezone ?? 'UTC')}</td>
                <td>{p.scope}</td>
                <td>{p.done}</td>
                <td>{p.plannedDone}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </details>
    </figure>
  )
}

export function SprintEvidence({
  sprint: s,
  project,
  cohort,
  receipts,
  exclude,
}: {
  exclude: ReadonlySet<string>
  sprint: SprintRow
  project: string
  cohort: Cohort
  receipts: boolean
}) {
  const visual = useVisualMode()
  const returnId = readTaskReturnFocus(useLocation().state)
  const timezone = s.timezone ?? 'UTC'
  function taskLink(t: Pick<SprintTask, 'id' | 'key' | 'title'>, id: string) {
    return (
      <TaskDetailLink
        taskId={t.id}
        params={{ project_id: project }}
        focusId={id}
        preserveHistoryState
        preserveTableScroll
        restoreFocusOnReturn
      >
        {t.key} {t.title}
      </TaskDetailLink>
    )
  }
  const tasks = s.tasks.filter((t) => !exclude.has(t.id) && inCohort(t, cohort))
  const visible = new Map(s.tasks.map((t) => [t.id, t]))
  return (
    <article className="cp-sprints__board">
      <SectionTitle as="h3">
        {s.name} ({s.teamName ?? 'Без команды'})
      </SectionTitle>
      {s.goal && <p>{s.goal}</p>}
      <dl className="cp-sprints__dates">
        <div>
          <dt>Старт</dt>
          <dd>{when(s.start, timezone)}</dd>
        </div>
        <div>
          <dt>Плановый конец</dt>
          <dd>{when(s.end, timezone)}</dd>
        </div>
        <div>
          <dt>{s.resultKind === 'closed' ? 'Закрытие' : 'Прогноз на'}</dt>
          <dd>{when(s.closed ?? s.result, timezone)}</dd>
        </div>
      </dl>
      <p>
        {stateNames[s.state] ?? s.state}
        {!isUtcTimeZone(timezone) && ', ' + timezone}, доска {s.board}, спринт{' '}
        {s.native},{' '}
        {s.source === 'import' ? 'Исторический импорт' : 'Коннектор'}
        {s.provider && ', ' + s.provider}
        {s.snapshot && ', состав прочитан ' + when(s.snapshot, timezone)}{' '}
        {receipts && s.receipt && (
          <Link to={adminLinks.receipt(s.receipt)}>Квитанция</Link>
        )}
      </p>
      {s.coverage !== 'complete' && (
        <p role="status">Неполная история. {coverageReason(s.reason)}</p>
      )}
      {visual &&
        s.metrics.planned !== null &&
        s.metrics.planned > 0 &&
        s.metrics.completed !== null && (
          <div className="pv-card">
            <div className="pv-between">
              <SectionTitle as="h3">Выполнение плана</SectionTitle>
              <b>
                {s.metrics.completed} из {s.metrics.planned}
              </b>
            </div>
            <span className="pv-track">
              <i
                className="pv-ok"
                style={{
                  width:
                    String(
                      Math.min(
                        100,
                        (100 * s.metrics.completed) / s.metrics.planned,
                      ),
                    ) + '%',
                }}
              />
            </span>
            <small>Осталось по плану · {s.metrics.remaining ?? '—'}</small>
          </div>
        )}
      {s.metrics.planned !== null && (
        <p>
          Исходный план — {s.metrics.planned}, готово из плана —{' '}
          {s.metrics.completed ?? '—'}, остаток — {s.metrics.remaining ?? '—'}.
        </p>
      )}
      {s.due && (
        <p>
          К плановому сроку готово {s.due.completed ?? '—'} из{' '}
          {s.due.planned ?? '—'} ({percent(s.due.ratio)}).
        </p>
      )}
      {s.metrics.estimate !== null && (
        <p>
          Оценка на старте — {s.metrics.estimate} {s.metrics.unit ?? ''}. С
          оценкой {s.metrics.estimatedTasks ?? '—'} из{' '}
          {s.metrics.planned ?? '—'} задач.
        </p>
      )}
      <ScopeChart sprint={s} />
      <h4>
        {cohorts[cohort]} ({tasks.length})
      </h4>
      {tasks.length > 0 ? (
        <DataTable label="Задачи спринта" bounded>
          <thead>
            <tr>
              <th>Задача</th>
              <th>Тип и эпик</th>
              <th>Состав</th>
              <th>Оценка на старте</th>
              <th>Исход</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <th>{taskLink(t, 'sprint-' + s.id + '-' + t.id)}</th>
                <td>
                  {relations[t.relation] ?? t.relation}
                  {t.epic && (
                    <>
                      <br />
                      {taskLink(t.epic, 'epic-' + s.id + '-' + t.id)}
                    </>
                  )}
                </td>
                <td>
                  {[
                    t.planned ? 'Исходный план' : null,
                    t.added ? 'Добавляли' : null,
                    t.removed ? 'Снимали' : null,
                  ]
                    .filter(Boolean)
                    .join(', ') || '—'}
                </td>
                <td>{t.estimate ?? '—'}</td>
                <td>{outcomes[t.outcome] ?? t.outcome}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <EmptyState title="В этой группе нет доступных задач спринта." />
      )}
      <SprintDaily sprint={s} project={project} />
      {visual && s.events.length > 0 && (
        <JournalPlot
          label="Изменения спринта"
          entries={s.events.map((e) => {
            const task = visible.get(e.task)
            return {
              id: e.id,
              at: e.at,
              state: kinds[e.kind] ?? e.kind,
              title: task
                ? [task.key, task.title].join(' ')
                : 'Событие спринта',
              note: [e.status, e.estimate].filter((n) => n != null).join(' · '),
              ...(e.kind === 'removed' ? { tone: 'partial' } : {}),
            }
          })}
        />
      )}
      <details
        open={returnId?.startsWith('event-' + s.id + '-') ? true : undefined}
      >
        <summary>История изменений ({s.events.length})</summary>
        {s.events.length > 0 ? (
          <ol>
            {s.events.map((e) => {
              const task = visible.get(e.task)
              return (
                <li key={e.id}>
                  {when(e.at, timezone)}
                  {', '}
                  {task && (
                    <>
                      {taskLink(task, 'event-' + s.id + '-' + e.id)}
                      {', '}
                    </>
                  )}
                  {kinds[e.kind] ?? e.kind} {e.status ?? ''} {e.estimate ?? ''}{' '}
                  {receipts && e.receipt && (
                    <Link to={adminLinks.receipt(e.receipt)}>Квитанция</Link>
                  )}
                </li>
              )
            })}
          </ol>
        ) : (
          <EmptyState title="Нет доступных событий спринта." />
        )}
      </details>
    </article>
  )
}
