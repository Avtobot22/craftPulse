import { PlugConnection } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useOutletContext } from 'react-router'
import { ApiError, listConnections } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import {
  SingleSelect,
  PageHeading,
  CursorPagination,
  EmptyState,
  ErrorState,
  LoadingState,
  SectionNavigation,
  UnavailableRedirect,
  useCursorSearch,
} from '@/shared/ui'
import {
  connectionStatuses,
  connectionStatusLabels,
  readConnectionCursorHistory,
} from '../model/connection-list'
import { ConnectionsTable } from './connections-table'
import './connections-page.css'

export function ConnectionsPage({ api }: { api: ApiClient }) {
  const { actions } = useOutletContext<CurrentUser>()
  const allowed = actions.includes('connections.manage')
  const canReadSync = actions.includes('sync.read')
  const { search, filter: updateFilter, page } = useCursorSearch()
  const { cursor, limit, goTo } = page
  const location = useLocation()
  const navigate = useNavigate()
  const filter = search.get('status')
  const status =
    filter === 'all'
      ? undefined
      : (connectionStatuses.find((value) => value === filter) ?? 'active')
  const previous =
    cursor && !page.previous.length
      ? readConnectionCursorHistory(location.state)
      : page.previous
  const query = useQuery({
    ...listConnections(api, {
      limit,
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
    }),
    enabled: allowed,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })

  const error = query.error instanceof ApiError ? query.error : null
  const correlationId = error?.problem?.correlation_id
  if (!allowed || error?.kind === 'forbidden') {
    return <UnavailableRedirect error={error} forbidden />
  }

  // Keep this page's rows mounted during a background refresh to preserve focus.
  const connections = query.isError
    ? undefined
    : query.data?.data.slice(0, limit)
  const nextCursor = connections ? (query.data?.next_cursor ?? null) : null

  const addConnection = () =>
    void navigate(routePaths.connectionNew, { state: { fromInspection: true } })
  const navigation = [
    ...(actions.includes('imports.create')
      ? [
          {
            id: 'import',
            inspection: true,
            label: 'Импорт',
            to: routePaths.importPackage,
          },
        ]
      : []),
    ...(canReadSync
      ? [
          {
            id: 'receipts',
            inspection: true,
            label: 'Журнал приёма',
            to: routePaths.receiptJournal,
          },
        ]
      : []),
  ]

  return (
    <section className="cp-connections" aria-labelledby="connections-heading">
      <PageHeading
        title="Подключения"
        icon={PlugConnection}
        id="connections-heading"
        description="Источники организации, области сбора и результаты последней синхронизации."
        actions={
          <>
            <SingleSelect
              className="cp-page-filter"
              aria-label="Статус подключения"
              value={status ?? 'all'}
              onValueChange={(value) => {
                updateFilter('status', value)
              }}
              options={[
                { value: 'all', content: 'Все статусы' },
                ...connectionStatuses.map((value) => ({
                  value: value,
                  content: connectionStatusLabels[value],
                })),
              ]}
            />

            <Button
              view="normal"
              size="xl"
              aria-label="Добавить подключение"
              onClick={addConnection}
            >
              Добавить
              <span className="cp-connections__add-detail"> подключение</span>
            </Button>
          </>
        }
        footer={
          navigation.length > 0 && (
            <SectionNavigation
              label="Импорт и приём данных"
              items={navigation}
            />
          )
        }
      />

      {query.isPending && <LoadingState />}
      {query.isError && (
        <ErrorState
          reason="Не удалось загрузить список подключений"
          {...(correlationId ? { correlationId } : {})}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )}
      {connections &&
        (connections.length ? (
          <ConnectionsTable
            api={api}
            connections={connections}
            canReadSync={canReadSync}
          />
        ) : !filter && !cursor ? (
          <EmptyState
            reason="filters"
            title="Нет активных подключений"
            action={{ label: 'Добавить подключение', onClick: addConnection }}
          />
        ) : status || cursor ? (
          <EmptyState
            reason="filters"
            title={
              cursor
                ? 'На этой странице нет подключений'
                : 'Нет подключений по фильтру'
            }
          />
        ) : (
          <EmptyState
            reason="source"
            action={{ label: 'Добавить подключение', onClick: addConnection }}
          />
        ))}
      {connections?.length || nextCursor || cursor ? (
        <CursorPagination
          label="Страницы подключений"
          cursor={cursor}
          previous={previous}
          next={nextCursor}
          limit={limit}
          received={connections?.length}
          goTo={goTo}
        />
      ) : null}
    </section>
  )
}
