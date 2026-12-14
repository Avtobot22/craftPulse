import type { ReactNode, ComponentProps } from 'react'
import { DataTable, EventJournal } from '@/shared/ui'

export function PipelineTable({
  label,
  columns,
  journal,
  caption,
  rows,
}: {
  label: string
  columns: readonly string[]
  journal?: Omit<ComponentProps<typeof EventJournal>, 'children'>
  caption?: ReactNode
  rows: readonly {
    key: string
    cells: readonly ReactNode[]
    current?: boolean
  }[]
}) {
  const table = (
    <DataTable label={label} className="cp-ci-table" bounded>
      {caption && <caption>{caption}</caption>}
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, cells, current }) => (
          <tr key={key} aria-current={current ? 'true' : undefined}>
            {columns.map((column, index) =>
              index === 0 ? (
                <th key={column} scope="row">
                  {cells[index]}
                </th>
              ) : (
                <td key={column}>{cells[index]}</td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
  return journal ? <EventJournal {...journal}>{table}</EventJournal> : table
}
