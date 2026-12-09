import { Button } from '@gravity-ui/uikit'
import { PaginationBar } from './paginated-content'

export function LoadMoreRows({
  label,
  buttonLabel,
  received,
  loading,
  onLoad,
}: {
  label: string
  buttonLabel: string
  received: number | undefined
  loading: boolean
  onLoad: () => void
}) {
  return (
    <PaginationBar
      className="cp-pagination-bar--load-more"
      label={label}
      summary={
        received === undefined ? null : `Показано строк: ${String(received)}`
      }
    >
      <Button size="m" view="outlined" loading={loading} onClick={onLoad}>
        {buttonLabel}
      </Button>
    </PaginationBar>
  )
}
