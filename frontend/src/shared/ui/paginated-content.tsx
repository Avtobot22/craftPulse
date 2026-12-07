import { Pagination, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import './paginated-content.css'

export function PaginationBar({
  label,
  summary,
  children,
}: {
  label: string
  summary: ReactNode
  children: ReactNode
}) {
  return (
    <nav className="cp-pagination-bar" aria-label={label}>
      <Text variant="caption-2" color="secondary" role="status">
        {summary}
      </Text>
      {children}
    </nav>
  )
}

export function PaginatedContent({
  label,
  page,
  pageSize,
  total,
  onPageChange,
  children,
}: {
  label: string
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  children: ReactNode
}) {
  return (
    <div className="cp-paginated-content">
      <PaginationBar
        label={label}
        summary={
          <>
            Показано {(page - 1) * pageSize + 1}–
            {Math.min(page * pageSize, total)} из {total}
          </>
        }
      >
        {total > pageSize && (
          <>
            <Pagination
              className="cp-paginated-content__desktop"
              page={page}
              pageSize={pageSize}
              total={total}
              size="m"
              onUpdate={onPageChange}
            />
            <div className="cp-paginated-content__mobile">
              <Text variant="caption-2" color="secondary">
                Страница {page} из {Math.ceil(total / pageSize)}
              </Text>
              <Pagination
                page={page}
                pageSize={pageSize}
                total={total}
                size="m"
                showPages={false}
                onUpdate={onPageChange}
              />
            </div>
          </>
        )}
      </PaginationBar>
      {children}
    </div>
  )
}
