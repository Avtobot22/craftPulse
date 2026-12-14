import { Button } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import {
  activityEntry,
  ActivityTime,
  activitySourceName,
  EventRow,
} from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import type { TimelineEvent, components, OpenCodes } from '@/shared/api'
import {
  EventJournal,
  SingleSelect,
  EmptyState,
  ErrorState,
  LoadingState,
  StaleState,
} from '@/shared/ui'
import { ApiError } from '@/shared/api'
import { taskHistoryFragment } from '../model/task-history-link'

const actorKinds = {
  human: 'Человек',
  bot: 'Бот',
  system: 'Система',
  unknown: 'Неизвестен',
} satisfies Record<components['schemas']['ActorRef']['kind'], string>

function isCardEdit(event: TimelineEvent) {
  return (
    event.event_kind === 'link_change' ||
    (event.event_kind === 'field_change' &&
      [
        'remoteworkitemlink',
        'issueparentassociation',
        'child',
        'components',
        'description',
        'issuetype',
        'duedate',
      ].includes(event.field?.toLowerCase() ?? ''))
  )
}

export function TaskHistory({
  events,
  historyFrom,
  accessLimited,
  accessNotes,
  pending,
  fetching,
  more,
  error,
  snapshotAt,
  loadMore,
  retry,
  historyAnchor,
  focusEventId,
}: {
  events: readonly TimelineEvent[]
  historyFrom: string | null
  accessLimited: boolean
  accessNotes: readonly OpenCodes<components['schemas']['AccessNote']>[]
  pending: boolean
  fetching: boolean
  more: boolean
  error: Error | null
  snapshotAt: number
  loadMore: () => void
  retry: () => void
  historyAnchor: boolean
  focusEventId?: string
}) {
  const [actor, setActor] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const lastAnchor = useRef<string | null>(null)
  const [includeEdits, setIncludeEdits] = useState(false)
  const filtered =
    actor === '' ? events : events.filter((event) => event.actor.kind === actor)
  const focusEvent = filtered.find(({ id }) => id === focusEventId)
  const work = filtered.filter((event) => !isCardEdit(event))
  const edits = filtered.length - work.length
  const canCollapse =
    edits > 0 && work.length > 0 && !(focusEvent && isCardEdit(focusEvent))
  const visible = canCollapse && !includeEdits ? work : filtered
  const targetId = taskHistoryFragment(focusEvent?.id)
  useEffect(() => {
    if (!historyAnchor) {
      lastAnchor.current = null
      return
    }
    if (pending || lastAnchor.current === targetId) return
    const element = focusEvent
      ? document.getElementById(targetId)
      : heading.current
    element?.scrollIntoView({ block: 'nearest' })
    lastAnchor.current = targetId
  }, [focusEvent, targetId, historyAnchor, pending])
  const correlationId =
    error instanceof ApiError ? error.problem?.correlation_id : undefined
  const failure = error && (
    <ErrorState
      reason="Не удалось загрузить историю задачи"
      {...(correlationId ? { correlationId } : {})}
      onRetry={retry}
      retrying={fetching}
    />
  )
  const history = (
    <>
      <RestrictedResults
        access_limited={accessLimited}
        access_notes={accessNotes}
      />
      {historyFrom && (
        <p>
          Граница истории: до <ActivityTime instant={historyFrom} /> часть
          событий может отсутствовать.
        </p>
      )}
      <label className="cp-task-detail__filter">
        Вид участника
        <SingleSelect
          value={actor}
          onValueChange={(value) => {
            setActor(value)
          }}
          options={[
            { value: '', content: 'Все участники' },
            ...Object.entries(actorKinds).map(([kind, label]) => ({
              value: kind,
              content: label,
            })),
          ]}
        />
      </label>
      {canCollapse && (
        <Button
          view="flat"
          aria-expanded={includeEdits}
          onClick={() => {
            setIncludeEdits(!includeEdits)
          }}
        >
          {includeEdits
            ? 'Скрыть изменения связей и полей'
            : 'Показать изменения связей и полей'}{' '}
          ({edits})
        </Button>
      )}
      {visible.length > 0 ? (
        <EventJournal
          key={focusEvent?.id ?? 'task-log'}
          id={'task-log-' + (focusEvent?.id ?? 'all')}
          label="Изменения задачи"
          disclosure="Список событий"
          initiallyOpen={!!focusEvent}
          entries={visible.map(activityEntry)}
        >
          <ol className="cp-task-detail__cards">
            {visible.map((event) => {
              const sourceName = activitySourceName(event.object.source_url)
              return (
                <li
                  key={event.id}
                  id={taskHistoryFragment(event.id)}
                  tabIndex={event.id === focusEventId ? -1 : undefined}
                >
                  <EventRow
                    event={event}
                    grouped
                    {...(sourceName ? { sourceName } : {})}
                  />
                </li>
              )
            })}
          </ol>
        </EventJournal>
      ) : (
        <EmptyState
          reason={actor === '' ? 'history' : 'filters'}
          description={
            more
              ? 'На загруженных страницах таких событий нет. Можно загрузить ещё.'
              : 'Среди доступных событий совпадений нет.'
          }
          {...(actor === ''
            ? {}
            : {
                action: {
                  label: 'Сбросить фильтр',
                  onClick: () => {
                    setActor('')
                  },
                },
              })}
        />
      )}
      {more && (
        <Button
          size="xl"
          loading={fetching}
          disabled={Boolean(failure)}
          onClick={loadMore}
        >
          Загрузить ещё
        </Button>
      )}
    </>
  )
  return (
    <section aria-labelledby="task-history">
      <h2 id="task-history" ref={heading} tabIndex={-1}>
        История задачи
      </h2>
      {pending ? (
        <LoadingState />
      ) : failure && !snapshotAt ? (
        failure
      ) : failure ? (
        <StaleState
          snapshotAt={new Date(snapshotAt).toISOString()}
          currentError={failure}
        >
          {history}
        </StaleState>
      ) : (
        history
      )}
    </section>
  )
}
