import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  DataTable,
  PaginatedContent,
  EmptyState,
  SectionCard,
} from '@/shared/ui'

export interface TableRow {
  index: number
  cells: ReactNode[]
  actionLabel?: string
  editText?: string
  actions?: ReactNode
  onEdit: () => void
}

export function StructureTable({
  title,
  columns,
  rows,
  activeIndex,
  onAdd,
  addLabel,
  unavailable,
  empty = 'Записей пока нет',
}: {
  title: string
  columns: string[]
  rows: TableRow[]
  activeIndex?: number | undefined
  onAdd?: (() => void) | undefined
  addLabel?: string
  unavailable?: string | undefined
  empty?: string
}) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const last = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, last)
  return (
    <SectionCard
      className="cp-org__list"
      title={title}
      titleProps={{ tabIndex: -1 }}
      actions={
        onAdd && (
          <Button disabled={Boolean(unavailable)} onClick={onAdd}>
            {addLabel ?? 'Добавить'}
          </Button>
        )
      }
    >
      {unavailable && <p>{unavailable}</p>}
      {rows.length ? (
        <PaginatedContent
          label={`Страницы: ${title}`}
          page={current}
          pageSize={pageSize}
          total={rows.length}
          onPageChange={(nextPage) => {
            setPage(nextPage)
          }}
          onPageSizeChange={(size) => {
            setPage(1)
            setPageSize(size)
          }}
        >
          <DataTable className="cp-org__table" label={title}>
            <thead>
              <tr>
                {columns.map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
                <th scope="col">Действия</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .slice((current - 1) * pageSize, current * pageSize)
                .map((row) => (
                  <tr
                    key={row.index}
                    data-selected={row.index === activeIndex || undefined}
                  >
                    {row.cells.map((cell, index) => (
                      <td key={index}>{cell}</td>
                    ))}
                    <td>
                      <div className="cp-org__row-actions">
                        <Button
                          type="button"
                          view={row.index === activeIndex ? 'outlined' : 'flat'}
                          aria-label={row.actionLabel}
                          onClick={row.onEdit}
                        >
                          {row.editText ?? 'Изменить'}
                        </Button>
                        {row.actions}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </DataTable>
        </PaginatedContent>
      ) : (
        <EmptyState title={empty} />
      )}
    </SectionCard>
  )
}
