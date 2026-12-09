import { Pagination, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { SingleSelect } from './single-select'
import './paginated-content.css'

export const pageSizes = [25, 50, 100] as const

export function PaginationPageSize({
  value,
  onChange,
}: {
  value: number
  onChange: (size: (typeof pageSizes)[number]) => void
}) {
  return (
    <label className="cp-pagination-size">
      Строк на странице
      <SingleSelect
        value={value}
        onValueChange={(value) => {
          const selected = value
          const size = pageSizes.find((option) => String(option) === selected)
          if (size !== undefined) onChange(size)
        }}
        size="m"
        width="auto"
        options={pageSizes.map((size) => ({ value: size, content: size }))}
      />
    </label>
  )
}

export function PaginationBar({
  label,
  summary,
  children,
  className,
}: {
  label: string
  summary: ReactNode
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
  onPageSizeChange,
  children,
}: {
  label: string
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: (typeof pageSizes)[number]) => void
  children: ReactNode
}) {
  return (
    <div className="cp-paginated-content">
      <PaginationBar
        label={label}
        summary={
          <>
            Показано {total === 0 ? 0 : (page - 1) * pageSize + 1}–
            {Math.min(page * pageSize, total)} из {total}
          </>
        }
      >
        {onPageSizeChange && (
          <PaginationPageSize value={pageSize} onChange={onPageSizeChange} />
        )}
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
