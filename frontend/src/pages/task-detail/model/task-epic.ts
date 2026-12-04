import type { TaskEpic } from '@/shared/api'

type EpicFlow = NonNullable<TaskEpic['flow']>
export type EpicPeriod = EpicFlow['periods'][number]
export type EpicEvent = EpicPeriod['events'][number]
export type EpicMember = TaskEpic['members'][number]

export const epicEventLabels = {
  created: 'Создано',
  added: 'Включено',
  removed: 'Исключено',
  closed: 'Впервые завершены',
  reopened: 'Переоткрыто',
} as const

export type EpicEventKind = keyof typeof epicEventLabels
export const epicEventKinds = Object.keys(epicEventLabels) as EpicEventKind[]

export const epicStatusLabels = {
  done: 'Завершены',
  active: 'В работе',
  wait: 'Ожидают',
  blocked: 'Заблокированы',
  intake: 'Поступили',
  cancelled: 'Отменены',
  duplicate: 'Дубликаты',
  unknown: 'Статус не сопоставлен',
} as const

export type EpicStatus = keyof typeof epicStatusLabels
export const epicStatuses = Object.keys(epicStatusLabels) as EpicStatus[]

export function epicStatus(member: EpicMember): EpicStatus {
  return (
    epicStatuses.find((status) => status === member.status.meaning) ?? 'unknown'
  )
}

export function hasVisibleMR(member: EpicMember) {
  return (
    member.merge_requests?.some(
      ({ object }) => object.kind === 'merge_request',
    ) ?? false
  )
}

export function epicEventName(kind: string) {
  const known = epicEventKinds.find((candidate) => candidate === kind)
  return known ? epicEventLabels[known] : 'Другое изменение'
}

export function epicOpenMembers({
  snapshot_members: members,
  scope,
  done,
}: EpicPeriod) {
  if (
    scope === null ||
    done === null ||
    members?.length !== scope ||
    members.filter((member) => member.done).length !== done ||
    members.some((member) => member.done && member.terminal_without_delivery)
  )
    return undefined
  return members.filter(
    (member) => !member.done && !member.terminal_without_delivery,
  )
}

const day = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

export function epicPeriodLabel(from: string, to: string) {
  const start = Date.parse(from)
  const end = Date.parse(to)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 'Даты периода неизвестны'
  }
  return day.formatRange(new Date(start), new Date(end - 1))
}

export function isCurrentEpicPeriod(
  to: string,
  asOf: string,
  step: 'week' | 'month',
) {
  const end = Date.parse(to)
  if (!Number.isFinite(end) || end !== Date.parse(asOf)) return false
  const date = new Date(end)
  const dayBoundary = end % 86_400_000 === 0
  return (
    !dayBoundary ||
    (step === 'week' ? date.getUTCDay() !== 1 : date.getUTCDate() !== 1)
  )
}
