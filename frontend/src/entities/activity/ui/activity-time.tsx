import { useContext } from 'react'
import { DisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import { eventTime } from '../lib/event-time'

export function ActivityTime({
  instant,
  offsetSeconds,
  useSourceTime = false,
}: {
  instant: string
  offsetSeconds?: number
  useSourceTime?: boolean
}) {
  const clock = useContext(DisplayTimeFormatter)
  const source = eventTime(instant, offsetSeconds)
  if (source === null) return 'Неизвестное время'
  if (!clock || useSourceTime || offsetSeconds !== undefined)
    return <time dateTime={instant}>{source}</time>

  return (
    <time dateTime={instant} title={'Время источника: ' + source}>
      {clock.format(new Date(instant))}
    </time>
  )
}
