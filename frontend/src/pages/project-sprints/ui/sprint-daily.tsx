import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import type { SprintRow } from '@/shared/api'
import { readTaskReturnFocus, routePaths } from '@/shared/config'

import { TaskDetailLink, EmptyState } from '@/shared/ui'

const changeNames: Record<string, string> = {
  added: 'Добавлена в спринт',
  removed: 'Снята со спринта',
  status: 'Изменился статус',
  estimate: 'Изменилась оценка',
}

interface Props {
  sprint: SprintRow
  project: string
}

export function SprintDaily(props: Props) {
  const returnId = readTaskReturnFocus(useLocation().state)
  const [open, setOpen] = useState(
    () =>
      returnId?.startsWith('sprint-daily-' + props.sprint.id + '-') ?? false,
  )
  return (
    <details
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open)
      }}
    >
      <summary>Дейли по задачам спринта</summary>
      {open && <SprintChanges {...props} />}
    </details>
  )
}

function SprintChanges({ sprint, project }: Props) {
  const [search, setSearch] = useSearchParams()
  const day =
    search.get('daily_date') ??
    (sprint.closed ?? new Date().toISOString()).slice(0, 10)
  const tasks = new Map(sprint.tasks.map((t) => [t.id, t]))
  const events = sprint.events
    .filter(
      (e) =>
        changeNames[e.kind] &&
        tasks.has(e.task) &&
        new Date(e.at).toISOString().slice(0, 10) === day,
    )
    .sort(
      (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id),
    )
  const visible = new Set<string>()
  const changes = events
    .filter((e) => {
      if (visible.has(e.task)) return false
      visible.add(e.task)
      return true
    })
    .slice(0, 3)
  const timeline = new URLSearchParams({
    daily: 'true',
    date: day,
    project_id: project,
  })
  return (
    <>
      {sprint.goal && <p>Цель спринта: {sprint.goal}</p>}
      <label>
        День обсуждения (UTC){' '}
        <input
          type="date"
          value={day}
          onChange={(e) => {
            const next = new URLSearchParams(search)
            if (e.target.value) next.set('daily_date', e.target.value)
            else next.delete('daily_date')
            setSearch(next, { replace: true, preventScrollReset: true })
          }}
        />
      </label>
      {changes.length ? (
        <>
          <p>
            Последние изменения по {changes.length} из {visible.size} затронутых
            задач.
          </p>
          <ol>
            {changes.map((e) => {
              const task = tasks.get(e.task)
              if (!task) return null
              return (
                <li key={e.id}>
                  {changeNames[e.kind]},{' '}
                  <TaskDetailLink
                    taskId={task.id}
                    params={{ project_id: project }}
                    focusId={'sprint-daily-' + sprint.id + '-' + e.id}
                    preserveHistoryState
                    restoreFocusOnReturn
                  >
                    {task.key} {task.title}
                  </TaskDetailLink>
                  {e.kind === 'status' && e.status && ', ' + e.status}
                  {e.kind === 'estimate' &&
                    e.estimate !== null &&
                    ', ' + String(e.estimate)}
                </li>
              )
            })}
          </ol>
        </>
      ) : (
        <EmptyState title="За этот день нет видимых изменений состава, статусов или оценок." />
      )}
      <Link
        to={{
          pathname: routePaths.projectTimeline,
          search: timeline.toString(),
        }}
      >
        Открыть изменения всего проекта за этот день
      </Link>
    </>
  )
}
