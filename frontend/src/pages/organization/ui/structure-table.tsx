import { Button } from '@gravity-ui/uikit'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { PaginatedContent } from '@/shared/ui'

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
  const heading = useRef<HTMLHeadingElement>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const last = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, last)
  return (
    <section className="cp-surface cp-org__list">
      <header className="cp-org__bar">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {onAdd && (
          <Button disabled={Boolean(unavailable)} onClick={onAdd}>
            {addLabel ?? 'Добавить'}
          </Button>
        )}
      </header>
      {unavailable && <p>{unavailable}</p>}
      {rows.length ? (
        <PaginatedContent
          label={`Страницы: ${title}`}
          page={current}
          pageSize={pageSize}
          total={rows.length}
          onPageChange={(nextPage) => {
            setPage(nextPage)
            heading.current?.focus()
          }}
          {...(rows.length > 25 && {
            onPageSizeChange: (size: 25 | 50 | 100) => {
              setPage(1)
              setPageSize(size)
              heading.current?.focus()
            },
          })}
        >
          <div
            className="cp-org__table"
            role="region"
            aria-label={title}
            tabIndex={0}
          >
            <table>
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
                            view={
                              row.index === activeIndex
                                ? 'outlined-action'
                                : 'flat'
                            }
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
            </table>
          </div>
        </PaginatedContent>
      ) : (
        <p>{empty}</p>
      )}
    </section>
  )
}
