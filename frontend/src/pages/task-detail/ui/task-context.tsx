import type { TaskDetailSearch } from '@/shared/config'
import { TaskDetailLink, EmptyState } from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import type { TaskDetail } from '../model/task-evidence'

import { TaskDescription } from './task-description'

export function TaskContext({
  task,
  scope,
}: {
  task: TaskDetail
  scope: TaskDetailSearch
}) {
  const related = task.related_tasks ?? []
  return (
    <>
      <section aria-labelledby="task-description">
        <h2 id="task-description">Описание задачи</h2>
        {task.description_document?.length ? (
          <TaskDescription nodes={task.description_document} />
        ) : task.description ? (
          <p className="cp-task-detail__description">{task.description}</p>
        ) : (
          <EmptyState title="Описание недоступно в полученных данных." />
        )}
      </section>
      <section aria-labelledby="task-related">
        <h2 id="task-related">Связанные задачи</h2>
        {related.length > 0 ? (
          <ul className="cp-task-detail__related">
            {related.map(({ to, kind, label }) => (
              <li key={`${kind}-${to.id}-${label}`}>
                <TaskDetailLink
                  taskId={to.id}
                  params={scope}
                  focusId={`task-related-${kind}-${to.id}-${encodeURIComponent(label)}`}
                  preserveHistoryState
                  restoreFocusOnReturn
                >
                  {basisLabel(to) || 'Открыть задачу'}
                </TaskDetailLink>
                <span>{label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Нет доступных связанных задач." />
        )}
      </section>
    </>
  )
}
