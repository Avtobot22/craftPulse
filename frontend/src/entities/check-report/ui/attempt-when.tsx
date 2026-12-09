import { StatusTime } from '@/shared/ui'

export function AttemptWhen({
  started,
  finished,
}: {
  started: string | null
  finished: string | null
}) {
  if (finished) return <StatusTime value={finished} />
  if (started)
    return (
      <>
        Начало · <StatusTime value={started} />
      </>
    )
  return 'Время неизвестно'
}
