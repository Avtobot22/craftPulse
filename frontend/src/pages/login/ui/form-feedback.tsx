import type { ReactNode } from 'react'
import { PendingStatus } from '@/shared/ui'

export function FormFeedback({
  error,
  pending = false,
  message,
  description,
}: {
  error: string | null
  pending?: boolean
  message?: string
  description?: ReactNode
}) {
  return (
    <div className="cp-login-feedback">
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !pending && description && <p>{description}</p>
      )}
      <PendingStatus pending={pending} {...(message ? { message } : {})} />
    </div>
  )
}
