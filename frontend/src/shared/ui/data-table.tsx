import type { ReactNode } from 'react'
import './data-table.css'

export function DataTable({
  label,
  labelledBy,
  className,
  bounded = false,
  children,
}: {
  label: string
  labelledBy?: string
  className?: string
  bounded?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={[
        'cp-data-table',
        bounded && 'cp-data-table_bounded',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
      >
        {children}
      </table>
    </div>
  )
}
