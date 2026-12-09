import { CircleCheck, CircleMinus, Clock } from '@gravity-ui/icons'
import { contractLabel, technicalLabels } from '@/shared/config'
import { StatusLabel } from '@/shared/ui'

export function FindingStatus({
  state,
  prefix = '',
}: {
  state: string
  prefix?: string
}) {
  const text = prefix + contractLabel(technicalLabels.findingState, state)
  switch (state) {
    case 'open':
    case 'newly_observed':
      return <StatusLabel text={text} icon={Clock} theme="warning" />
    case 'resolved':
      return <StatusLabel text={text} icon={CircleCheck} theme="success" />
    default:
      return <StatusLabel text={text} icon={CircleMinus} theme="normal" />
  }
}
