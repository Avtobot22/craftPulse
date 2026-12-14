import {
  CircleCheck,
  CircleQuestion,
  CircleMinus,
  TriangleExclamation,
  CircleXmark,
} from '@gravity-ui/icons'
import { Flex, Icon, Text } from '@gravity-ui/uikit'
import { StatusLabel } from './status-label'

const states = {
  PROVISIONAL: {
    text: 'частично',
    icon: TriangleExclamation,
    theme: 'warning',
  },
  BOUNDED: { text: 'известна граница', icon: CircleMinus, theme: 'info' },
  NOT_EVALUATED: { text: 'не проверено', icon: CircleXmark, theme: 'normal' },
  UNKNOWN: { text: 'неизвестно', icon: CircleQuestion, theme: 'unknown' },
  NOT_APPLICABLE: { text: 'неприменимо', icon: CircleMinus, theme: 'normal' },
  ASSESSED: { text: 'оценено', icon: CircleCheck, theme: 'success' },
} as const
export type DataState = keyof typeof states
export interface DataStateBadgeProps {
  state: DataState
  reason?: string
  inline?: boolean
}
export function DataStateBadge({ state, reason, inline }: DataStateBadgeProps) {
  const { text, icon, theme } = states[state]
  const badge = inline ? (
    <Flex inline alignItems="center" gap="spacing-1">
      <Icon aria-hidden data={icon} size={15} />
      <span>{text}</span>
    </Flex>
  ) : (
    <StatusLabel text={text} icon={icon} theme={theme} />
  )
  if (!reason) return badge
  return (
    <Flex inline alignItems="center" wrap gap="spacing-2">
      {badge}
      <Text variant="caption-1">{reason}</Text>
    </Flex>
  )
}
