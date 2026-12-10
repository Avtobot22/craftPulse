import { Pagination, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { PaginationPageSize } from './pagination-page-size'
import type { PageSize } from './pagination-page-size'
import './paginated-content.css'

export function PaginationBar({
  label,
  summary,
  sizeControl,
  children,
  className,
}: {
  label: string
  summary: ReactNode
  sizeControl?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <nav
      className={
        className ? `cp-pagination-bar ${className}` : 'cp-pagination-bar'
      }
      aria-label={label}
    >
      {sizeControl}
      <Text
        variant="caption-2"
        color="secondary"
        role="status"
        className={sizeControl ? 'cp-pagination-bar__announcement' : ''}
      >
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
  onPageSizeChange,
  children,
}: {
  label: string
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: PageSize) => void
  children: ReactNode
}) {
  return (
    <div className="cp-paginated-content">
      <PaginationBar
        label={label}
        sizeControl={
          onPageSizeChange && (
            <PaginationPageSize value={pageSize} onChange={onPageSizeChange} />
          )
        }
        summary={
          <>
            Страница {page} из {Math.max(1, Math.ceil(total / pageSize))}.{' '}
            Показано {total === 0 ? 0 : (page - 1) * pageSize + 1}–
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
