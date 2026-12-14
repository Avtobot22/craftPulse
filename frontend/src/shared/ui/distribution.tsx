import type { ReactNode } from 'react'
import { FactBar } from './snapshot-facts'
import './distribution.css'

interface Part<T> {
  key: T
  label: string
  count: number
  tone?: 'issue' | 'partial' | 'muted' | 'unknown' | undefined
  variant?: number | undefined
  accessibleName?: string
}

// Only use stacked bars for mutually exclusive groups sharing a denominator.
export function Distribution<T extends string | number>({
  label,
  parts,
  selected,
  onSelect,
  view = 'stack',
  children,
  disabled = false,
}: {
  label: string
  parts: Part<T>[]
  selected: T | undefined
  onSelect?: ((key: T) => void) | undefined
  view?: 'stack' | 'legend' | 'bars'
  children?: ReactNode
  disabled?: boolean
}) {
  const total = parts.reduce((sum, p) => sum + p.count, 0)
  return (
    <div
      className="cp-distribution"
      role="group"
      aria-label={label}
      data-view={view}
    >
      {view === 'stack' && total > 0 && (
        <div className="cp-distribution__stack" aria-hidden="true">
          {parts.map(
            (p) =>
              p.count > 0 && (
                <i
                  key={p.key}
                  data-tone={p.tone}
                  data-variant={p.variant}
                  style={{ flex: p.count }}
                />
              ),
          )}
        </div>
      )}
      {children}
      {parts.map(
        ({ key, label: name, count, tone, variant, accessibleName }) => {
          const content = (
            <>
              <i />
              {name} <b>{count}</b>
              {view === 'bars' && (
                <FactBar value={count} maximum={total} label={name} />
              )}
            </>
          )
          return onSelect ? (
            <button
              key={key}
              type="button"
              aria-label={accessibleName}
              aria-pressed={selected === key}
              disabled={disabled || !count}
              data-tone={tone}
              data-variant={variant}
              onClick={() => {
                onSelect(key)
              }}
            >
              {content}
            </button>
          ) : (
            <span key={key} data-tone={tone} data-variant={variant}>
              {content}
            </span>
          )
        },
      )}
    </div>
  )
}
