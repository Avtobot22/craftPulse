export interface TaskHistoryFocus {
  eventId: string
  at: number | null
}

const eventHash =
  /^#task-history-event-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/iu

export function taskHistoryFocus(hash: string, value: string | null) {
  const eventId = eventHash.exec(hash)?.[1]?.toLowerCase()
  if (!eventId) return undefined
  const at = value ? Date.parse(value) : NaN
  return { eventId, at: Number.isFinite(at) ? at : null }
}

export function taskHistoryFragment(eventId?: string) {
  return eventId ? 'task-history-event-' + eventId : 'task-history'
}
