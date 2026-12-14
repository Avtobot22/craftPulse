import { Button } from '@gravity-ui/uikit'
import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import type { TaskEpic } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import {
  EventJournal,
  DataTable,
  TaskDetailLink,
  EmptyState,
} from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import {
  epicEventKinds,
  epicEventLabels,
  epicEventName,
  epicOpenMembers,
  epicPeriodLabel,
  isCurrentEpicPeriod,
} from '../model/task-epic'
import type {
  EpicEvent,
  EpicEventKind,
  EpicMember,
  EpicPeriod,
} from '../model/task-epic'
import { taskHistoryFragment } from '../model/task-history-link'
import { EpicProgressChart } from './epic-progress-chart'
import { EpicSnapshotChanges } from './epic-snapshot-changes'
import { TaskEpicMRs } from './task-epic-mrs'

type Step = 'week' | 'month'
type Slice = EpicEventKind | 'readiness' | 'open'

const readinessPercent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})

export function TaskEpicFlow({
  epic,
  scope,
  canReadMR,
}: {
  epic: TaskEpic
  scope: TaskDetailSearch
  canReadMR: boolean
}) {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const step = params.get('epic_step') === 'week' ? 'week' : 'month'
  const flow = epic.flow
  const periods = useMemo(() => {
    if (!flow) return []
    const source = step === 'week' ? flow.weeks : flow.periods
    return [...source].sort((a, b) => Date.parse(b.from) - Date.parse(a.from))
  }, [flow, step])
  const period = periods.find(({ from }) => from === params.get('epic_period'))
  const rawSelection = params.get('epic_event')
  const kind =
    rawSelection === 'readiness' || rawSelection === 'open'
      ? rawSelection
      : epicEventKinds.find((value) => value === rawSelection)
  const evidenceHeading = useRef<HTMLHeadingElement>(null)
  const scrollToEvidence = useRef(false)

  useEffect(() => {
    if (period && scrollToEvidence.current) {
      evidenceHeading.current?.scrollIntoView({ block: 'nearest' })
      scrollToEvidence.current = false
    }
  }, [period, kind])

  function chooseStep(value: Step) {
    const next = new URLSearchParams(params)
    if (value === 'week') next.set('epic_step', value)
    else next.delete('epic_step')
    next.delete('epic_period')
    next.delete('epic_event')
    setParams(next, { replace: true, preventScrollReset: true, state })
  }

  function choosePeriod(at: string, event?: Slice) {
    if (period?.from === at && kind === event) {
      evidenceHeading.current?.scrollIntoView({ block: 'nearest' })
      return
    }
    const next = new URLSearchParams(params)
    next.set('epic_period', at)
    if (event) next.set('epic_event', event)
    else next.delete('epic_event')
    scrollToEvidence.current = true
    setParams(next, { replace: true, preventScrollReset: true, state })
  }

  return (
    <section aria-labelledby="task-epic-flow">
      <h3 id="task-epic-flow">Динамика состава</h3>
      {!flow || !periods.length ? (
        <EmptyState title="Недостаточно данных об изменениях состава." />
      ) : (
        <>
          <p>
            {epicPeriodLabel(flow.from, flow.to)} UTC. Динамика прямых задач.
            Доля переоткрытий учитывает первое завершение и 30 дней наблюдения.
          </p>
          {flow.partial && (
            <p>
              История доступна частично. Для неполных периодов показаны
              известные события.
            </p>
          )}
          <div
            className="cp-epic-controls"
            role="group"
            aria-label="Разбивка динамики"
          >
            <Button
              view="flat"
              size="m"
              type="button"
              selected={step === 'month'}
              onClick={() => {
                chooseStep('month')
              }}
            >
              По месяцам
            </Button>
            <Button
              view="flat"
              size="m"
              type="button"
              selected={step === 'week'}
              onClick={() => {
                chooseStep('week')
              }}
            >
              По неделям
            </Button>
          </div>
          <EpicProgressChart
            periods={periods}
            onSelect={(bucket, slice) => {
              choosePeriod(bucket.from, slice)
            }}
          />
          <DataTable
            className="cp-epic-flow-grid cp-epic-periods"
            label="Динамика состава по периодам"
            bounded
          >
            <thead>
              <tr>
                <th scope="col">Период</th>
                {epicEventKinds.map((event) => (
                  <th key={event} scope="col">
                    {epicEventLabels[event]}
                  </th>
                ))}
                <th scope="col">Готовность к концу периода</th>
                <th scope="col">Открыто на конец периода</th>
                <th scope="col">Переоткрыты за 30 дней</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((row) => {
                const label = epicPeriodLabel(row.from, row.to)
                return (
                  <tr key={row.from}>
                    <th scope="row">
                      {row.events.length ? (
                        <Button
                          view="flat"
                          size="m"
                          type="button"
                          selected={row.from === period?.from && !kind}
                          onClick={() => {
                            choosePeriod(row.from)
                          }}
                        >
                          {label}
                        </Button>
                      ) : (
                        label
                      )}
                      {row.partial && (
                        <span className="cp-epic-meta">История неполная</span>
                      )}
                      {isCurrentEpicPeriod(row.to, flow.to, step) && (
                        <span className="cp-epic-meta">Текущий период</span>
                      )}
                    </th>
                    {epicEventKinds.map((event) => {
                      const count = row[event]
                      const text = row.partial && count === 0 ? '—' : count
                      const hasDetails =
                        count > 0 &&
                        row.events.some((item) => item.kind === event)
                      return (
                        <td key={event}>
                          {hasDetails ? (
                            <Button
                              view="flat"
                              size="m"
                              type="button"
                              aria-label={`${label}, ${epicEventLabels[event]} ${String(count)}`}
                              selected={
                                row.from === period?.from && kind === event
                              }
                              onClick={() => {
                                choosePeriod(row.from, event)
                              }}
                            >
                              {text}
                            </Button>
                          ) : (
                            text
                          )}
                        </td>
                      )
                    })}
                    <td>
                      <PeriodReadiness
                        period={row}
                        label={label}
                        selected={
                          row.from === period?.from && kind === 'readiness'
                        }
                        onOpen={() => {
                          choosePeriod(row.from, 'readiness')
                        }}
                      />
                    </td>
                    <td>
                      <PeriodOpen
                        period={row}
                        label={label}
                        selected={row.from === period?.from && kind === 'open'}
                        onOpen={() => {
                          choosePeriod(row.from, 'open')
                        }}
                      />
                    </td>
                    <td>
                      <PeriodReopenRate rate={row.reopen_rate} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
          {period && (
            <EpicPeriodEvidence
              period={period}
              previous={periods.find((row) => row.to === period.from)}
              kind={kind}
              scope={scope}
              headingRef={evidenceHeading}
              members={canReadMR ? epic.members : []}
            />
          )}
        </>
      )}
    </section>
  )
}

function PeriodOpen({
  period,
  label,
  selected,
  onOpen,
}: {
  period: EpicPeriod
  label: string
  selected: boolean
  onOpen: () => void
}) {
  const members = epicOpenMembers(period)
  if (!members) return '—'
  const count = members.length
  return count > 0 ? (
    <Button
      view="flat"
      size="m"
      type="button"
      aria-label={`${label}, Открыто на конец периода ${String(count)}`}
      selected={selected}
      onClick={onOpen}
    >
      {count}
    </Button>
  ) : (
    count
  )
}

function PeriodReopenRate({ rate }: { rate: EpicPeriod['reopen_rate'] }) {
  return (
    <>
      {rate.value === null
        ? '—'
        : `${String(rate.numerator)} из ${String(rate.denominator)} (${readinessPercent.format(rate.value)})`}
      {rate.immature > 0 && (
        <span className="cp-epic-meta">
          Наблюдение продолжается ({rate.immature})
        </span>
      )}
      {rate.incomplete > 0 && (
        <span className="cp-epic-meta">
          Неполная история ({rate.incomplete})
        </span>
      )}
      {rate.value === null && rate.immature === 0 && rate.incomplete === 0 && (
        <span className="cp-epic-meta">
          {rate.partial ? 'Неполные данные' : 'Зрелой когорты нет'}
        </span>
      )}
    </>
  )
}

function PeriodReadiness({
  period,
  label,
  selected,
  onOpen,
}: {
  period: EpicPeriod
  label: string
  selected: boolean
  onOpen: () => void
}) {
  if (period.done === null || period.scope === null) return '—'
  if (period.scope === 0) return 'Пустой состав'
  const count = `${String(period.done)} из ${String(period.scope)}`
  return (
    <>
      {period.snapshot_members?.length ? (
        <Button
          view="flat"
          size="m"
          type="button"
          aria-label={`${label}, Готовность ${count}`}
          selected={selected}
          onClick={onOpen}
        >
          {count}
        </Button>
      ) : (
        count
      )}
      {period.progress !== null && (
        <span className="cp-epic-meta">
          {readinessPercent.format(period.progress)}
        </span>
      )}
    </>
  )
}

function EpicPeriodEvidence({
  period,
  previous,
  kind,
  scope,
  headingRef,
  members,
}: {
  previous: EpicPeriod | undefined
  period: EpicPeriod
  kind: Slice | undefined
  scope: TaskDetailSearch
  headingRef: RefObject<HTMLHeadingElement | null>
  members: TaskEpic['members']
}) {
  const requests = new Map(
    members.map((member) => [member.task.id, member.merge_requests]),
  )
  const isSnapshot = kind === 'readiness' || kind === 'open'
  const snapshot =
    kind === 'open'
      ? epicOpenMembers(period)
      : kind === 'readiness'
        ? period.snapshot_members
        : undefined
  const events = period.events.filter((event) => !kind || event.kind === kind)
  const title =
    kind === 'open'
      ? 'Открытые задачи'
      : kind === 'readiness'
        ? 'Готовность'
        : kind
          ? epicEventLabels[kind]
          : ''
  return (
    <section aria-labelledby="task-epic-evidence">
      <h4 id="task-epic-evidence" tabIndex={-1} ref={headingRef}>
        {title ? title + ', ' : ''}
        {epicPeriodLabel(period.from, period.to)}
      </h4>
      {kind === 'readiness' && (
        <EpicSnapshotChanges
          previous={previous}
          period={period}
          scope={scope}
        />
      )}
      {snapshot?.length ? (
        <ul
          className="cp-epic-members"
          aria-label={
            kind === 'open'
              ? 'Открытые к концу периода'
              : 'Состав к концу периода'
          }
        >
          {snapshot.map(
            ({ task, done, terminal_without_delivery: terminal }) => (
              <EpicEvidenceRow
                key={task.id}
                id={`epic-readiness-${task.id}`}
                task={task}
                detail={
                  done
                    ? 'Завершена к концу периода'
                    : terminal
                      ? 'Закрыта без результата'
                      : 'В составе к концу периода'
                }
                scope={scope}
                requests={requests.get(task.id)}
              />
            ),
          )}
        </ul>
      ) : snapshot ? (
        <EmptyState
          title={
            kind === 'open'
              ? 'На конец периода открытых задач нет.'
              : 'Состав к концу периода пуст.'
          }
        />
      ) : isSnapshot ? (
        <EmptyState title="Состав к концу периода недоступен." />
      ) : events.length ? (
        <>
          {kind && events.length < period[kind] && (
            <p>Подробности доступны для части событий.</p>
          )}
          <EventJournal
            id="epic-events"
            label="Изменения за выбранный период"
            disclosure="Список событий и задач"
            entries={events.map((e, i) => ({
              id: String(i),
              at: e.at,
              state: epicEventName(e.kind),
              title: basisLabel(e.task) || 'Задача',
            }))}
          >
            <ul
              className="cp-epic-members"
              aria-label="События выбранного периода"
            >
              {events.map((event, index) => {
                const id = `epic-event-${event.task.id}-${String(index)}`
                return (
                  <EpicEvidenceRow
                    key={id}
                    id={id}
                    task={event.task}
                    detail={epicEventName(event.kind)}
                    scope={scope}
                    requests={requests.get(event.task.id)}
                    event={event}
                  />
                )
              })}
            </ul>
          </EventJournal>
        </>
      ) : (
        <EmptyState title="Подробности событий недоступны." />
      )}
    </section>
  )
}

function EpicEvidenceRow({
  id,
  task,
  detail,
  scope,
  requests,
  event,
}: {
  id: string
  task: EpicEvent['task']
  detail: string
  scope: TaskDetailSearch
  requests: EpicMember['merge_requests']
  event?: EpicEvent
}) {
  return (
    <li>
      <div>
        <TaskDetailLink
          taskId={task.id}
          params={scope}
          focusId={id}
          preserveHistoryState
          restoreFocusOnReturn
        >
          {basisLabel(task) || 'Открыть задачу'}
        </TaskDetailLink>
        <span className="cp-epic-meta">
          {detail}
          {event && (
            <>
              {' '}
              , <ActivityTime instant={event.at} />
            </>
          )}
        </span>
        <TaskEpicMRs requests={requests} scope={scope} prefix={id} />
      </div>
      <TaskDetailLink
        taskId={task.id}
        params={{ ...scope, ...(event?.event_id && { history_at: event.at }) }}
        focusId={`${id}-history`}
        fragment={taskHistoryFragment(event?.event_id)}
        preserveHistoryState
        restoreFocusOnReturn
      >
        История задачи
      </TaskDetailLink>
    </li>
  )
}
