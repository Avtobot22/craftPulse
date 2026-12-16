import type { components, OpenCodes } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import { TaskDetailLink, SectionTitle } from '@/shared/ui'
import { taskStatusLabel } from '../model/task-list-search'

type Task = OpenCodes<components['schemas']['TaskSummary']>
export function TaskBoard({
  tasks,
  scope,
}: {
  tasks: Task[]
  scope: TaskDetailSearch
}) {
  const lanes = [
    { title: 'К работе', states: ['intake'] },
    { title: 'В работе', states: ['active'] },
    { title: 'Ожидание', states: ['wait', 'blocked'] },
    { title: 'Завершены', states: ['done', 'cancelled', 'duplicate'] },
  ]
  const states = lanes.flatMap((l) => l.states)
  const other = tasks.filter((t) => !states.includes(t.status.meaning))
  const columns = lanes.map((l) => ({
    ...l,
    items: tasks.filter((t) => l.states.includes(t.status.meaning)),
  }))
  if (other.length)
    columns.push({ title: 'Другие статусы', states: [], items: other })
  return (
    <div
      className="pv-board"
      aria-label="Канбан задач на странице"
      role="group"
    >
      {columns.map(({ title, items }) => (
        <section className="pv-card" key={title}>
          <div className="pv-between">
            <SectionTitle as="h3">{title}</SectionTitle>
            <b>{items.length}</b>
          </div>
          <span className="pv-track">
            <i
              className={
                title === 'Завершены'
                  ? 'pv-ok'
                  : title === 'Ожидание'
                    ? 'pv-wait'
                    : 'pv-ink'
              }
              style={{
                width: String((100 * items.length) / tasks.length) + '%',
              }}
            />
          </span>
          {items.map((t) => (
            <div key={t.id} className="pv-ticket" data-over={t.over_target}>
              <TaskDetailLink
                taskId={t.id}
                params={scope}
                preserveHistoryState
                restoreFocusOnReturn
              >
                {[t.key, t.title].filter(Boolean).join(' · ') ||
                  'Открыть задачу'}
              </TaskDetailLink>
              <small>
                {t.status.name || taskStatusLabel(t.status.meaning)}
                {t.assignee?.display_name
                  ? ' · ' + t.assignee.display_name
                  : ''}
              </small>
              {t.over_target && <strong>Срок превышен</strong>}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
