import type { ReactNode } from 'react'
import { useVisualMode } from '../lib/visual-mode'
import './snapshot-facts.css'

// Facts use dt/dd pairs. Linked actions use li elements in both modes.
export function FactList({
  children,
  classicClassName,
  layout = 'default',
  label,
}: {
  children: ReactNode
  classicClassName: string
  layout?: 'default' | 'inline' | 'actions'
  label?: string
}) {
  const visual = useVisualMode()
  const Tag = layout === 'actions' ? 'ul' : 'dl'
  return (
    <Tag
      className={visual ? 'cp-fact-list' : classicClassName}
      data-layout={visual ? layout : undefined}
      aria-label={label}
    >
      {children}
    </Tag>
  )
}

export function FactBar(props: {
  value: number | null | undefined
  maximum?: number | null | undefined
  kind?: 'part' | 'relative' | 'split' | 'threshold'
  label: string
}) {
  const { value, label, kind = 'part' } = props
  const maximum = 'maximum' in props ? props.maximum : 1
  const visual = useVisualMode()
  if (
    !visual ||
    value == null ||
    maximum == null ||
    !Number.isFinite(value) ||
    !Number.isFinite(maximum) ||
    value < 0 ||
    maximum <= 0
  )
    return null
  const exceeds = value > maximum
  if (exceeds && kind !== 'threshold') return null
  const extent = Math.max(value, maximum)
  return (
    <span
      className="cp-fact-bar"
      data-kind={kind}
      data-exceeds={exceeds}
      role="img"
      aria-label={label}
      title={label}
    >
      <span style={{ width: String((100 * value) / extent) + '%' }} />
      {kind === 'threshold' && (
        <i style={{ left: String((100 * maximum) / extent) + '%' }} />
      )}
    </span>
  )
}

export interface FactRow {
  key: string
  label: ReactNode
  cells: ReactNode[]
}

// A row represents one observation context. Rendering the same cells in
// narrow and wide layouts keeps the reading order and links intact.
export function FactTable({
  label,
  dimension,
  compact = false,
  columns,
  rows,
}: {
  label: string
  compact?: boolean
  dimension: string
  columns: readonly string[]
  rows: FactRow[]
}) {
  return (
    <div className="cp-fact-matrix" data-compact={compact}>
      <table aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{dimension}</th>
            {columns.map((name, i) => (
              <th key={i} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {columns.map((name, i) => (
                <td key={i} data-label={name}>
                  <div className="cp-fact-cell">
                    {row.cells[i] ?? (
                      <span className="cp-fact-note">Нет данных</span>
                    )}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
