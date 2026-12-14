import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { ReactNode } from 'react'

export function PreviewList<T>({
  items,
  limit,
  className,
  label,
  children,
}: {
  items: readonly T[]
  limit: number
  className: string
  label: string
  children: (item: T) => ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <div role="list" aria-label={label} className={className}>
        {(expanded ? items : items.slice(0, limit)).map(children)}
      </div>
      {items.length > limit && (
        <Button
          view="flat"
          size="m"
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded)
          }}
        >
          {expanded
            ? 'Свернуть список'
            : 'Показать ещё ' + String(items.length - limit)}
        </Button>
      )}
    </>
  )
}
