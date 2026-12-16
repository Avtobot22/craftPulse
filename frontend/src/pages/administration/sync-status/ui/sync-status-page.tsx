import { PageHeading, EmptyState } from '@/shared/ui'
import { Pulse } from '@gravity-ui/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { generatePath, useOutletContext, useParams } from 'react-router'
import { SyncDataKind } from '@/entities/sync'
import {
  ApiError,
  getConnection,
  getSyncStatus,
  isUnavailableError,
  type ApiClient,
} from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { adminLinks, readTechnicalId, routePaths } from '@/shared/config'
import {
  ErrorState,
  LoadingState,
  SectionNavigation,
  StatusTime,
  UnavailableRedirect,
} from '@/shared/ui'
import { CredentialValidity } from './credential-validity'
import { ConnectionActions } from './connection-actions'
import { ConnectionHeader } from './connection-header'
import { ReconcileSummary } from './reconcile-summary'
import { SyncRuns } from './sync-runs'
import './sync-status-page.css'

const refreshInterval = 5_000

export function SyncStatusPage({ api }: { api: ApiClient }) {
  const connectionId = readTechnicalId(useParams().connectionId)
  const { actions } = useOutletContext<CurrentUser>()
  const canReadSync = actions.includes('sync.read')
  const canManage = actions.includes('connections.manage')
  if (!connectionId || (!canReadSync && !canManage)) {
    return <UnavailableRedirect forbidden />
  }
  return (
    <SyncStatusContent
      key={connectionId}
      api={api}
      connectionId={connectionId}
      canReadSync={canReadSync}
      canManage={canManage}
    />
  )
}

function SyncStatusContent({
  api,
  connectionId,
  canReadSync,
  canManage,
}: {
  api: ApiClient
  connectionId: string
  canReadSync: boolean
  canManage: boolean
}) {
  const canAssign =
    useOutletContext<CurrentUser>().actions.includes('org.manage')
  const client = useQueryClient()
  const connection = useQuery({
    ...getConnection(api, connectionId),
    enabled: canManage,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })
  const sync = useQuery({
    ...getSyncStatus(api, connectionId),
    enabled: canReadSync,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: ({ state }) => {
      const data = state.data
      return state.fetchStatus === 'idle' &&
        data?.connection_status === 'active' &&
        ((data.paused_until !== null &&
          Date.parse(data.paused_until) > state.dataUpdatedAt) ||
          data.last_reconcile?.outcome === 'running' ||
          data.data_kinds.some((kind) => kind.phase === 'backfill'))
        ? refreshInterval
        : false
    },
  })
  const refresh = useCallback(async () => {
    const refreshQuery = async (queryKey: readonly string[]) => {
      const inFlight = client.isFetching({ queryKey, exact: true }) > 0
      const invalidate = () =>
        client.invalidateQueries(
          { queryKey, exact: true },
          { cancelRefetch: false },
        )
      await invalidate()
      // If this joined an older GET, read again after it settles.
      if (inFlight) await invalidate()
    }
    await Promise.all([
      ...(canManage
        ? [refreshQuery(getConnection(api, connectionId).queryKey)]
        : []),
      ...(canReadSync
        ? [refreshQuery(getSyncStatus(api, connectionId).queryKey)]
        : []),
    ])
  }, [api, canManage, canReadSync, client, connectionId])

  const resource = canManage ? connection.data : undefined
  const data = canReadSync && !sync.isError ? sync.data : undefined
  const readConnection = connection.refetch
  const connectionStatus = resource?.data.status
  const syncStatus = data?.connection_status
  useEffect(() => {
    // The sync poll can discover revocation before the connection details are reread.
    if (connectionStatus && syncStatus && connectionStatus !== syncStatus) {
      void readConnection({ cancelRefetch: false })
    }
  }, [connectionStatus, readConnection, syncStatus])

  if (canManage && isUnavailableError(connection.error))
    return <UnavailableRedirect error={connection.error} />
  if (canReadSync && isUnavailableError(sync.error))
    return <UnavailableRedirect error={sync.error} />
  const status = data?.connection_status ?? resource?.data.status
  const effectiveStatus =
    status === 'access_lost' || resource?.data.status === 'access_lost'
      ? 'access_lost'
      : status
  const pausedUntil = data
    ? data.paused_until
    : (resource?.data.paused_until ?? null)
  const rateLimited =
    pausedUntil !== null &&
    Date.parse(pausedUntil) >
      (data ? sync.dataUpdatedAt : connection.dataUpdatedAt)
  const connectionCorrelation =
    connection.error instanceof ApiError
      ? connection.error.problem?.correlation_id
      : undefined
  const syncCorrelation =
    sync.error instanceof ApiError
      ? sync.error.problem?.correlation_id
      : undefined
  const source = resource?.data
  const navigation = [
    ...(source?.adapter_kind === 'builtin' &&
    effectiveStatus &&
    effectiveStatus !== 'disconnected'
      ? [
          {
            id: 'configure',
            inspection: true,
            label: 'Настроить подключение и области',
            to: generatePath(routePaths.connectionDetail, {
              connectionId: encodeURIComponent(source.id),
            }),
          },
        ]
      : []),
    ...(effectiveStatus &&
    canAssign &&
    source?.scopes.some(({ area_id }) => area_id)
      ? [
          {
            id: 'assign',
            inspection: true,
            label: 'Назначить области проектам',
            to: routePaths.organization,
          },
        ]
      : []),
    ...(canReadSync
      ? [
          {
            id: 'receipts',
            inspection: true,
            label: 'Журнал приёма сбора',
            to: adminLinks.receiptJournal({
              connection_id: connectionId,
              channel: 'sync',
            }),
          },
          {
            id: 'conflicts',
            inspection: true,
            label: 'Конфликты приёма организации',
            to: adminLinks.ingestConflicts(),
          },
        ]
      : []),
  ]

  return (
    <section className="cp-sync-status" aria-label="Состояние сбора">
      <PageHeading
        title="Состояние сбора"
        icon={Pulse}
        description="Синхронизация, полнота истории и состояние подключения к источнику."
        footer={
          <SectionNavigation
            back
            label={
              canReadSync ? 'Диагностика приёма' : 'Действия с подключением'
            }
            items={navigation}
          />
        }
      />
      {resource && effectiveStatus && (
        <ConnectionHeader connection={resource.data} status={effectiveStatus} />
      )}
      {!resource && effectiveStatus === 'access_lost' && (
        <p className="cp-surface" role="status">
          Доступ к источнику потерян. Текущие результаты этого источника
          неизвестны. Для возобновления сбора нужно заменить учётные данные.
        </p>
      )}
      {canManage && connection.isPending && <LoadingState />}
      {canManage && connection.isError && (
        <ErrorState
          reason="Не удалось загрузить подключение"
          {...(connectionCorrelation
            ? { correlationId: connectionCorrelation }
            : {})}
          retrying={connection.isFetching}
          onRetry={() => void connection.refetch({ cancelRefetch: false })}
        />
      )}
      {rateLimited && effectiveStatus !== 'access_lost' && (
        <p className="cp-surface" role="status">
          Лимит источника, следующий запрос не раньше{' '}
          <StatusTime value={pausedUntil} />
        </p>
      )}
      {resource?.data.sync_paused && effectiveStatus === 'active' && (
        <p className="cp-surface" role="status">
          Сбор приостановлен. Уже загруженные данные сохранены.
        </p>
      )}
      {resource &&
        !connection.isError &&
        effectiveStatus !== 'disconnected' &&
        effectiveStatus !== 'deleted' && (
          <CredentialValidity
            key={resource.data.id + (resource.data.credential_expires_at ?? '')}
            api={api}
            resource={resource}
            refresh={refresh}
            status={effectiveStatus}
            collected={data?.data_kinds.map((k) => k.data_kind) ?? []}
          />
        )}
      {resource && !connection.isError && (
        <ConnectionActions
          api={api}
          resource={resource}
          refresh={refresh}
          status={effectiveStatus}
        />
      )}
      {!canReadSync && (
        <EmptyState title="Недостаточно прав для чтения состояния сбора" />
      )}
      {canReadSync && sync.isPending && <LoadingState />}
      {canReadSync && sync.isError && (
        <ErrorState
          reason="Не удалось загрузить состояние сбора"
          {...(syncCorrelation ? { correlationId: syncCorrelation } : {})}
          retrying={sync.isFetching}
          onRetry={() => void sync.refetch({ cancelRefetch: false })}
        />
      )}
      {canReadSync && canManage && (
        <SyncRuns
          api={api}
          connectionId={connectionId}
          refresh={refresh}
          kinds={data?.data_kinds ?? []}
          status={effectiveStatus}
          paused={resource?.data.sync_paused ?? false}
          rateLimited={rateLimited}
          reconcileRunning={data?.last_reconcile?.outcome === 'running'}
          canRun={Boolean(resource) && !connection.isError}
          credentialsSetAt={resource?.data.credentials_set_at ?? null}
        />
      )}
      {!canManage &&
        data?.data_kinds.map((kind) => (
          <div key={kind.data_kind} className="cp-surface">
            <SyncDataKind data={kind} />
          </div>
        ))}
      {data?.data_kinds.length === 0 && (
        <EmptyState title="Состояние по видам данных ещё не получено" />
      )}
      {data && <ReconcileSummary reconcile={data.last_reconcile} />}
    </section>
  )
}
