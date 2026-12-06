export function PendingStatus({
  pending,
  message = 'Отправляем запрос…',
}: {
  pending: boolean
  message?: string
}) {
  return (
    <span className="cp-pending-status" aria-live="polite">
      {pending ? message : ''}
    </span>
  )
}
