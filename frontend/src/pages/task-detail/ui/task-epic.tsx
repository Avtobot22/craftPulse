import { Button } from '@gravity-ui/uikit'
import { useLocation, useSearchParams } from 'react-router'
import type { TaskEpic as Epic } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import { EpicTaskTree } from '@/entities/epic'
import { EmptyState } from '@/shared/ui'
import {
  epicStatus,
  epicStatusLabels,
  epicStatuses,
  hasVisibleMR,
} from '../model/task-epic'
import { EpicMRMatrix } from './epic-mr-matrix'
import { TaskEpicFlow } from './task-epic-flow'
import { TaskEpicMRs } from './task-epic-mrs'
import './task-epic.css'

const snapshot = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})

export function TaskEpic({
  epic,
  scope,
  canReadMR,
}: {
  epic: Epic
  scope: TaskDetailSearch
  canReadMR: boolean
}) {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const selected = epicStatuses.find(
    (status) => status === params.get('epic_status'),
  )
  const totals = new Map(epicStatuses.map((status) => [status, 0]))
  for (const member of epic.members) {
    const status = epicStatus(member)
    totals.set(status, (totals.get(status) ?? 0) + 1)
  }
  const direct = epic.members.filter(({ relation }) => relation === 'child')
  const showMatrix = canReadMR && epic.kind === 'epic' && direct.length > 0
  const filter = showMatrix && selected ? params.get('epic_mr') : null
  const mr = filter === 'linked' || filter === 'unlinked' ? filter : null
  const members = (mr ? direct : epic.members).filter(
    (member) =>
      (!selected || epicStatus(member) === selected) &&
      (!mr || hasVisibleMR(member) === (mr === 'linked')),
  )
  const completed = direct.filter(
    (member) => epicStatus(member) === 'done',
  ).length
  const stamp = Date.parse(epic.as_of)

  function chooseStatus(status: string, evidence?: 'linked' | 'unlinked') {
    const next = new URLSearchParams(params)
    if (evidence) next.set('epic_mr', evidence)
    else next.delete('epic_mr')
    if (status) next.set('epic_status', status)
    else next.delete('epic_status')
    setParams(next, { replace: true, preventScrollReset: true, state })
  }

  return (
    <section className="cp-task-epic" aria-labelledby="task-epic">
      <h2 id="task-epic">
        {epic.kind === 'epic' ? 'Эпик' : 'Декомпозиция задачи'}
      </h2>
      {epic.access_limited && (
        <p>Права в источниках ограничивают охват. Показаны доступные задачи.</p>
      )}
      <h3>Состав и готовность</h3>
      {epic.members.length > 0 ? (
        <>
          <p>
            {direct.length > 0 ? (
              <>
                <meter
                  min={0}
                  max={direct.length}
                  value={completed}
                  aria-label="Готовность доступных прямых задач"
                />{' '}
                <strong>
                  {completed} из {direct.length}
                </strong>{' '}
                доступных прямых задач завершены.
              </>
            ) : (
              'В доступном составе показаны подзадачи.'
            )}
            {Number.isFinite(stamp) && (
              <>
                {' '}
                Снимок{' '}
                <time dateTime={epic.as_of}>{snapshot.format(stamp)} UTC</time>.
              </>
            )}
          </p>
          <div
            className="cp-epic-controls"
            role="group"
            aria-label="Состав по статусам"
          >
            <Button
              view="flat"
              size="m"
              type="button"
              selected={!selected}
              onClick={() => {
                chooseStatus('')
              }}
            >
              Все ({epic.members.length})
            </Button>
            {epicStatuses.map((status) => {
              const count = totals.get(status) ?? 0
              return (
                count > 0 && (
                  <Button
                    view="flat"
                    size="m"
                    key={status}
                    type="button"
                    selected={!mr && selected === status}
                    onClick={() => {
                      chooseStatus(status)
                    }}
                  >
                    {epicStatusLabels[status]} ({count})
                  </Button>
                )
              )
            })}
          </div>
          {mr && selected && (
            <p role="status">
              {epicStatusLabels[selected]},{' '}
              {mr === 'linked' ? 'с видимым MR' : 'без видимого MR'}, прямых
              задач: {members.length}
            </p>
          )}
          {members.length ? (
            <EpicTaskTree
              members={members}
              allMembers={epic.members}
              scope={scope}
              prefix="epic-member"
              {...(canReadMR && {
                renderEvidence: (member) => (
                  <TaskEpicMRs
                    requests={member.merge_requests}
                    scope={scope}
                    prefix={`epic-member-${member.task.id}`}
                  />
                ),
              })}
            />
          ) : (
            <EmptyState
              reason="filters"
              title="Для выбранного статуса нет доступных задач."
            />
          )}
          {showMatrix && (
            <EpicMRMatrix
              members={direct}
              selected={selected}
              mr={mr}
              choose={chooseStatus}
            />
          )}
        </>
      ) : (
        <EmptyState
          title={
            epic.access_limited
              ? 'Состав пока недоступен.'
              : 'В составе пока нет задач.'
          }
        />
      )}
      <TaskEpicFlow epic={epic} scope={scope} canReadMR={canReadMR} />
    </section>
  )
}
