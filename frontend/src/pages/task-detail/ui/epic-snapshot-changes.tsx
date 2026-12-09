import { useLocation } from 'react-router'
import { readTaskReturnFocus } from '@/shared/config'
import type { TaskDetailSearch } from '@/shared/config'
import { TaskDetailLink } from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import { epicOpenMembers } from '../model/task-epic'
import type { EpicPeriod } from '../model/task-epic'

type SnapshotMember = NonNullable<EpicPeriod['snapshot_members']>[number]

function snapshot(period: EpicPeriod) {
  if (period.partial || !period.snapshot_members || !epicOpenMembers(period))
    return undefined
  const byId = new Map(period.snapshot_members.map((row) => [row.task.id, row]))
  return byId.size === period.scope ? byId : undefined
}

export function EpicSnapshotChanges({
  previous,
  period,
  scope,
}: {
  previous: EpicPeriod | undefined
  period: EpicPeriod
  scope: TaskDetailSearch
}) {
  const returnId = readTaskReturnFocus(useLocation().state)
  if (previous?.to !== period.from) return null
  const before = snapshot(previous)
  const after = snapshot(period)
  if (!before || !after)
    return (
      <p>Для сравнения нужны два последовательных полных снимка состава.</p>
    )
  const entered: SnapshotMember[] = [],
    left: SnapshotMember[] = [],
    finished: SnapshotMember[] = [],
    noLongerDone: SnapshotMember[] = []
  for (const [id, row] of after) {
    const old = before.get(id)
    if (!old) entered.push(row)
    else if (!old.done && row.done) finished.push(row)
    else if (old.done && !row.done) noLongerDone.push(row)
  }
  for (const [id, row] of before) {
    if (!after.has(id)) left.push(row)
  }
  const groups = [
    { label: 'Появились в составе', rows: entered },
    { label: 'Вышли из состава', rows: left },
    { label: 'Перешли в завершённые', rows: finished },
    { label: 'Вышли из завершённых', rows: noLongerDone },
  ]
  return (
    <section aria-label="Изменения между снимками">
      <h5>Что изменилось с конца прошлого периода?</h5>
      <p>
        Было завершено {previous.done} из {before.size}, стало {period.done} из{' '}
        {after.size}. Сравниваем состав на две даты. Переходы между статусами
        считаем для задач, присутствующих на обе даты.
      </p>
      {groups.some((group) => group.rows.length) ? (
        groups
          .filter((group) => group.rows.length > 0)
          .map(({ label, rows }) => (
            <details
              key={label}
              open={
                rows.some(({ task }) => returnId === 'epic-diff-' + task.id) ||
                undefined
              }
            >
              <summary>
                {label} ({rows.length})
              </summary>
              <ul>
                {rows.map(({ task }) => (
                  <li key={task.id}>
                    <TaskDetailLink
                      taskId={task.id}
                      params={scope}
                      focusId={'epic-diff-' + task.id}
                      preserveHistoryState
                      restoreFocusOnReturn
                    >
                      {basisLabel(task) || 'Открыть задачу'}
                    </TaskDetailLink>
                  </li>
                ))}
              </ul>
            </details>
          ))
      ) : (
        <p>Состав и признаки завершения совпадают.</p>
      )}
    </section>
  )
}
