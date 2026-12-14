import { FileText } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router'
import { ApiError, isUnavailableError, listReceipts } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { adminLinks, routePaths } from '@/shared/config'
import {
  CursorPagination,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeading,
  SectionNavigation,
  UnavailableRedirect,
  useCursorSearch,
} from '@/shared/ui'
import {
  readJournalFilters,
  ReceiptJournalFilters,
} from './receipt-journal-filters'
import { ReceiptJournalTable } from './receipt-journal-table'
import './receipt-journal.css'

export function ReceiptJournalPage({ api }: { api: ApiClient }) {
  const { actions } = useOutletContext<CurrentUser>()
  const allowed = actions.includes('sync.read')
  const { search, filter, updateFilters, page } = useCursorSearch()
  const filters = readJournalFilters(search)
  const receipts = useQuery({
    ...listReceipts(api, {
      ...filters,
      limit: page.limit,
      ...(page.cursor ? { cursor: page.cursor } : {}),
    }),
    enabled: allowed,
  })

  if (!allowed) return <UnavailableRedirect forbidden />
  if (isUnavailableError(receipts.error))
    return <UnavailableRedirect error={receipts.error} />

  const data = receipts.isError ? undefined : receipts.data
  const error = receipts.error instanceof ApiError ? receipts.error : null
  const correlationId = error?.problem?.correlation_id
  const filtered = Object.keys(filters).length > 0 || Boolean(page.cursor)

  return (
    <section
      className="cp-receipt-journal"
      aria-labelledby="receipt-journal-heading"
    >
      <PageHeading
        title="Журнал приёма"
        icon={FileText}
        id="receipt-journal-heading"
        description="Импорты, синхронизации и итоги обработки данных."
        footer={
          <SectionNavigation
            label="Импорт и конфликты приёма"
            back
            items={[
              ...(actions.includes('imports.create')
                ? [
                    {
                      id: 'import',
                      inspection: true,
                      label: 'Импортировать файл',
                      to: routePaths.importPackage,
                    },
                  ]
                : []),
              {
                id: 'conflicts',
                inspection: true,
                label: 'Конфликты приёма организации',
                to: adminLinks.ingestConflicts(),
              },
            ]}
          />
        }
      />
      <ReceiptJournalFilters
        api={api}
        actions={actions}
        filters={filters}
        onChange={filter}
        onReset={() => {
          updateFilters({ channel: '', status: '', connection_id: '' })
        }}
      />
      {receipts.isPending && <LoadingState />}
      {receipts.isError && (
        <ErrorState
          reason="Не удалось загрузить журнал приёма"
          {...(correlationId ? { correlationId } : {})}
          retrying={receipts.isFetching}
          onRetry={() => void receipts.refetch()}
        />
      )}
      {data && (
        <>
          {data.data.length ? (
            <ReceiptJournalTable receipts={data.data} />
          ) : (
            <EmptyState
              reason={filtered ? 'filters' : 'source'}
              title={
                filtered
                  ? 'Пакетов по фильтру на этой странице нет'
                  : 'Пакеты ещё не поступали'
              }
            />
          )}
          <CursorPagination
            {...page}
            label="Страницы журнала приёма"
            next={data.next_cursor}
            received={data.data.length}
            goTo={(...args) => {
              page.goTo(...args)
            }}
          />
        </>
      )}
    </section>
  )
}
