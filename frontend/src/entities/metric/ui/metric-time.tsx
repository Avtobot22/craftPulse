import { isDateTime, isUtcTimeZone } from '@/shared/lib/date-time'

export function MetricTime({
  value,
  timeZone,
}: {
  value: string | null
  timeZone: string
}) {
  if (!value) return <>Нет данных</>
  if (!isDateTime(value)) return <>{value}</>
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone,
  }).format(new Date(value))
  return (
    <time dateTime={value} title={value}>
      {formatted}
      {!isUtcTimeZone(timeZone) && ' ' + timeZone}
    </time>
  )
}
