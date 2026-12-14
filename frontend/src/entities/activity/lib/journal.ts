import type { TimelineEvent } from '@/shared/api'
import { contractLabel, contractLabels } from '@/shared/config'
import type { JournalEntry } from '@/shared/ui'

export function activityEntry(event: TimelineEvent): JournalEntry {
  const field = event.field?.toLowerCase()
  const changed = event.event_kind === 'field_change'
  const before = event.before_account_name ?? event.before_value
  const after = event.after_account_name ?? event.after_value
  const transition =
    changed && field !== 'description' && (before !== null || after !== null)
      ? [before ?? 'Не задано', after ?? 'Не задано'].join(' → ')
      : undefined
  return {
    id: event.id,
    at: event.event_time,
    state:
      field === 'status'
        ? 'Смена статуса'
        : contractLabel(contractLabels.eventKind, event.event_kind),
    title:
      transition ??
      (changed && field === 'description'
        ? 'Описание обновлено'
        : (event.object.display_key ?? event.object.title ?? 'Событие задачи')),
    note: [
      changed && field !== 'description' && event.field,
      event.actor.display_name,
    ]
      .filter(Boolean)
      .join(' · '),
  }
}
