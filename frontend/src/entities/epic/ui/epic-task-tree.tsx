import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import type { TaskEpic } from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  readTaskReturnFocus,
} from '@/shared/config'
import type { TaskDetailSearch } from '@/shared/config'
import { HistoryDisclosure, TaskDetailLink } from '@/shared/ui'
import './epic-task-tree.css'

type Member = TaskEpic['members'][number]

function name({ display_key, title }: Member['task']) {
  return [display_key, title].filter(Boolean).join(' ')
}

interface TreeProps {
  members: readonly Member[]
  allMembers?: readonly Member[]
  scope: TaskDetailSearch
  prefix: string
  renderEvidence?: (member: Member) => ReactNode
}

export function EpicTaskTree({
  members,
  allMembers = members,
  scope,
  prefix,
  renderEvidence,
}: TreeProps) {
  const returningFocus = readTaskReturnFocus(useLocation().state)
  const taskNames = new Map(allMembers.map(({ task }) => [task.id, name(task)]))
  const parentIds = new Set(
    members
      .filter(({ relation }) => relation === 'child')
      .map(({ task }) => task.id),
  )
  const childrenByParent = new Map<string, Member[]>()
  const roots = members.filter((member) => {
    const parent = member.parent_task_id
    if (member.relation !== 'subtask' || !parent || !parentIds.has(parent))
      return true
    const children = childrenByParent.get(parent) ?? []
    children.push(member)
    childrenByParent.set(parent, children)
    return false
  })

  function taskRow(member: Member) {
    const { task, status, relation, parent_task_id: parentId } = member
    const parent = parentId ? taskNames.get(parentId) : undefined
    const knownStatus =
      status.meaning !== 'unknown' &&
      Object.hasOwn(contractLabels.taskStatus, status.meaning)
    return (
      <>
        <div>
          <TaskDetailLink
            taskId={task.id}
            params={scope}
            focusId={`${prefix}-${task.id}`}
            preserveHistoryState
            preserveTableScroll
            restoreFocusOnReturn
          >
            {name(task) || 'Открыть задачу'}
          </TaskDetailLink>
          <span className="cp-epic-meta">
            {relation === 'subtask'
              ? `Подзадача${parent ? ', ' + parent : ''}`
              : 'Дочерняя задача'}
          </span>
          {renderEvidence?.(member)}
        </div>
        <div>
          <span className="cp-epic-tree-status" data-status={status.meaning}>
            {status.name ||
              contractLabel(
                contractLabels.taskStatus,
                knownStatus ? status.meaning : 'unknown',
              )}
          </span>
          {status.name && !knownStatus && (
            <span className="cp-epic-meta">Статус не сопоставлен</span>
          )}
        </div>
      </>
    )
  }

  return (
    <ul className="cp-epic-members" aria-label="Задачи в составе">
      {roots.map((member) => {
        const children = childrenByParent.get(member.task.id) ?? []
        const done = children.filter(
          (child) => child.status.meaning === 'done',
        ).length
        return (
          <li key={member.task.id}>
            {taskRow(member)}
            {children.length > 0 && (
              <HistoryDisclosure
                disclosureId={`${prefix}-branch-${member.task.id}`}
                className="cp-epic-branch"
                initiallyOpen={children.some(
                  ({ task }) => returningFocus === `${prefix}-${task.id}`,
                )}
              >
                <summary>
                  Подзадачи · {done} из {children.length} завершено
                </summary>
                <ul className="cp-epic-members">
                  {children.map((child) => (
                    <li key={child.task.id}>{taskRow(child)}</li>
                  ))}
                </ul>
              </HistoryDisclosure>
            )}
          </li>
        )
      })}
    </ul>
  )
}
