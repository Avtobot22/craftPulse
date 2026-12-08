import { ChevronLeft, ChevronRight, ChevronsLeft } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { PaginationBar, PaginationPageSize } from './paginated-content'
import './cursor-pagination.css'

export function CursorPagination({
  label,
  cursor,
  next,
  previous,
  limit,
  received,
  fixedSize = false,
  loading = false,
  goTo,
}: {
  label: string
  cursor: string
  next: string | null
  previous: readonly string[]
  limit: number
  received: number | undefined
  fixedSize?: boolean
  loading?: boolean
  goTo: (cursor: string, previous: string[], limit: string) => void
}) {
  const page = !cursor ? 1 : previous[0] === '' ? previous.length + 1 : null
  const nextCursor =
    next && next !== cursor && !previous.includes(next) ? next : null
  const first = Boolean(cursor && previous.length === 0)
  const backLabel = first ? 'К первой странице' : 'Предыдущая страница'
  const nextLabel = 'Следующая страница'
  const pageLabel =
    page === null ? 'Текущая страница' : `Страница ${String(page)}`
  const goBack = () => {
    goTo(previous.at(-1) ?? '', previous.slice(0, -1), String(limit))
  }
  const goForward = () => {
    if (nextCursor) goTo(nextCursor, [...previous, cursor], String(limit))
  }

  return (
    <PaginationBar
      label={label}
      summary={
        <>
          <span aria-current="page">{pageLabel}</span>
          {received !== undefined && `. Получено ${String(received)}`}
        </>
      }
    >
      <div className="cp-cursor-pagination__controls">
        {!fixedSize && (
          <PaginationPageSize
            value={limit}
            onChange={(size) => {
              goTo('', [], String(size))
            }}
          />
        )}
        <div className="cp-cursor-pagination__arrows">
          <Button
            size="m"
            view="outlined"
            disabled={loading || !cursor}
            aria-label={backLabel}
            title={backLabel}
            onClick={goBack}
          >
            <Icon data={first ? ChevronsLeft : ChevronLeft} size={16} />
          </Button>
          <Button
            size="m"
            view="outlined"
            disabled={loading || !nextCursor}
            aria-label={nextLabel}
            title={nextLabel}
            onClick={goForward}
          >
            <Icon data={ChevronRight} size={16} />
          </Button>
        </div>
      </div>
    </PaginationBar>
  )
}
