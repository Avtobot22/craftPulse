import {
  CircleCheck,
  CircleQuestion,
  CircleXmark,
  Clock,
  Minus,
  Xmark,
} from '@gravity-ui/icons'
import { contractLabel, contractLabels } from '@/shared/config'
import { StatusLabel } from '@/shared/ui'

const styles = {
  success: { icon: CircleCheck, theme: 'success' },
  failed: { icon: CircleXmark, theme: 'danger' },
  running: { icon: Clock, theme: 'info' },
  canceled: { icon: Xmark, theme: 'normal' },
  skipped: { icon: Minus, theme: 'normal' },
  unknown: { icon: CircleQuestion, theme: 'normal' },
} as const

export function CIOutcome({ outcome }: { outcome: string }) {
  const style =
    Object.entries(styles).find(([key]) => key === outcome)?.[1] ??
    styles.unknown
  return (
    <StatusLabel
      {...style}
      text={contractLabel(contractLabels.ciOutcome, outcome)}
    />
  )
}
