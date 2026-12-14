import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { ActivityTime, ActorKindBadge } from '@/entities/activity'
import type { ProjectTimelineParams, TimelineEvent } from '@/shared/api'
import { contractLabel, contractLabels } from '@/shared/config'
import type { TimelineReturn } from '../model/timeline-return'
import { useTimelineReturnPosition } from '../model/use-timeline-return-position'
import { objectLabel } from '../model/timeline-search'
import { TimelineEventDetails } from './timeline-event-details'

function discussion(e: TimelineEvent) {
  switch (e.event_kind) {
    case 'reviewer_removed':
      return 'Кто возьмёт следующее ревью?'
    case 'link_change':
      return 'Проверьте, влияет ли изменившаяся связь на очередь работ.'
    case 'pipeline_finished':
      return ['failed', 'failure'].includes(e.after_value ?? '')
        ? 'Какое задание упало и кто проверит результат?'
        : 'Какие изменения теперь можно проверить?'
    case 'reopened':
      return 'Что потребуется для повторного завершения?'
    case 'field_change':
      return 'Нужно ли изменить план после этого перехода?'
    default:
      return 'Кто выполняет следующий шаг по этому изменению?'
  }
}

export function DailyBrief({
  events,
  projectId,
  params,
  returnPosition,
}: {
  events: TimelineEvent[]
  projectId: string
  params: ProjectTimelineParams
  returnPosition: TimelineReturn
}) {
  const [selected, setSelected] = useState(returnPosition?.focusId ?? '')
  useTimelineReturnPosition(returnPosition)
  return (
    <ol className="cp-timeline__groups" aria-label="Изменения для обсуждения">
      {events.map((e) => {
        const rowId = 'daily-' + e.id
        const related = events.filter(
          (other) =>
            other.id !== e.id &&
            other.object.id === e.object.id &&
            other.object.kind === e.object.kind,
        )
        return (
          <li key={e.id} className="cp-timeline__row cp-timeline__brief">
            <strong>{objectLabel(e.object)}</strong>
            <ActivityTime instant={e.event_time} />
            <p>
              {contractLabel(contractLabels.eventKind, e.event_kind)}
              {e.field && ': ' + e.field}
              {(e.before_value !== null || e.after_value !== null) && (
                <>
                  {': '}
                  {e.before_account_name ?? e.before_value ?? '—'} →{' '}
                  {e.after_account_name ?? e.after_value ?? '—'}
                </>
              )}
            </p>
            <div>
              <ActorKindBadge kind={e.actor.kind} /> {e.actor.display_name}
            </div>
            <p>{discussion(e)}</p>
            {related.length > 0 && (
              <p>
                Другие события этого объекта{' '}
                {related.map((other) => (
                  <a key={other.id} href={'#daily-' + other.id}>
                    <ActivityTime instant={other.event_time} />
                  </a>
                ))}
              </p>
            )}
            <Button
              view="flat"
              size="m"
              id={rowId}
              type="button"
              aria-expanded={selected === rowId}
              onClick={() => {
                setSelected(selected === rowId ? '' : rowId)
              }}
            >
              Открыть событие
            </Button>
            {selected === rowId && (
              <TimelineEventDetails
                id={rowId + '-details'}
                event={e}
                rowId={rowId}
                pageCount={1}
                projectId={projectId}
                params={params}
              />
            )}
          </li>
        )
      })}
    </ol>
  )
}
