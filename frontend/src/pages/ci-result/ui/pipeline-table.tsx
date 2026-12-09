import type { ReactNode } from 'react'
import { DataTable } from '@/shared/ui'

export function PipelineTable({
  label,
  columns,
  rows,
}: {
  label: string
  columns: readonly string[]
  rows: readonly {
    key: string
    cells: readonly ReactNode[]
    current?: boolean
  }[]
}) {
  return (
    <DataTable label={label} className="cp-ci-table" bounded>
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
}
