import { TaskDetailLink } from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import type { TaskDetail } from '../model/task-evidence'

export function TaskContext({ task }: { task: TaskDetail }) {
  const related = task.related_tasks ?? []
  return (
    <>
      <section aria-labelledby="task-description">
        <h2 id="task-description">Описание задачи</h2>
        {task.description ? (
          <p className="cp-task-detail__description">{task.description}</p>
        ) : (
          <p>Описание недоступно в полученных данных.</p>
        )}
      </section>
      {related.length > 0 && (
        <section aria-labelledby="task-related">
          <h2 id="task-related">Связанные задачи</h2>
          <ul className="cp-task-detail__cards">
            {related.map(({ to, kind, label }, index) => (
              <li key={`${kind}-${to.id}-${label}`}>
                <p>{label}</p>
                <TaskDetailLink
                  taskId={to.id}
                  focusId={`task-related-${String(index)}`}
                >
                  {basisLabel(to) || 'Открыть задачу'}
                </TaskDetailLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
