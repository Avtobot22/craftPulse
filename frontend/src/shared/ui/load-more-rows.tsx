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
      label={label}
      summary={received === undefined ? null : `Показано строк: ${received}`}
    >
      <Button size="m" view="outlined" loading={loading} onClick={onLoad}>
        {buttonLabel}
      </Button>
    </PaginationBar>
  )
}
