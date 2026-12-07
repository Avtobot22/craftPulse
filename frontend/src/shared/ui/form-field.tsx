import { useId } from 'react'
import type { ReactNode } from 'react'
import './form-field.css'

export function FormField({
  label,
  id: explicitId,
  error,
  reserveError = false,
  children,
}: {
  label: string
  id?: string
  error?: string | undefined
  reserveError?: boolean
  children: (id: string, errorId: string | undefined) => ReactNode
}) {
  const generatedId = useId()
  const id = explicitId ?? generatedId
  const errorId = id + '-error'
  return (
    <div className="cp-form-field">
      <label htmlFor={id}>{label}</label>
      {children(id, error ? errorId : undefined)}
      {(Boolean(error) || reserveError) && (
        <div className="cp-form-field__error" id={errorId}>
          {error}
        </div>
      )}
    </div>
  )
}
