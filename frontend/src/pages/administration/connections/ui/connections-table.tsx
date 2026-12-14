import { useState } from 'react'
import { generatePath } from 'react-router'
import { expiryWarning } from '@/entities/connection'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import { contractLabel, providerLabel, routePaths } from '@/shared/config'
import { StatusTime, InspectionLink } from '@/shared/ui'
import { connectionStatusLabels } from '../model/connection-list'
import { ConnectionSyncSummary } from './connection-sync-summary'

type Connection = OpenCodes<components['schemas']['Connection']>

export function ConnectionsTable({
  api,
  connections,
  canReadSync,
}: {
  api: ApiClient
  connections: readonly Connection[]
  canReadSync: boolean
}) {
  const [now] = useState(Date.now)
  return (
    <div
      className="cp-surface cp-connections__scroll"
      role="region"
      aria-label="Таблица подключений"
      tabIndex={0}
    >
      <table className="cp-connections__table" aria-label="Подключения">
        <thead>
          <tr>
            <th scope="col">Подключение</th>
            <th scope="col">Статус</th>

            <th scope="col">Последний успешный сбор</th>
            <th scope="col">Подробности</th>
          </tr>
        </thead>
        <tbody>
          {connections.map((connection) => {
            const {
              id,
              name,
              status,
              provider,
              instance,
              scopes,
              last_success_at,
            } = connection
            const warning =
              status === 'active'
                ? expiryWarning(connection.credential_expires_at, now)
                : undefined
            const path =
              status === 'draft'
                ? routePaths.connectionDetail
                : routePaths.syncStatus
            return (
              <tr key={id}>
                <th scope="row">
                  <InspectionLink
                    id={'connection-' + id}
                    to={generatePath(path, {
                      connectionId: encodeURIComponent(id),
                    })}
                  >
                    {name}
                  </InspectionLink>
                  <div className="cp-connections__provider">
                    {providerLabel(provider)}
                  </div>
                </th>
                <td>
                  <span className="cp-connections__status" data-status={status}>
                    {contractLabel(connectionStatusLabels, status)}
                  </span>
                  {warning && <p>{warning}</p>}
                </td>
                <td>
                  <StatusTime value={last_success_at} />
                </td>
                <td>
                  <details>
                    <summary>Источник и сбор</summary>
                    <div>{instance.base_url ?? 'Адрес не указан'}</div>
                    <div>Редакция: {instance.edition ?? 'нет данных'}</div>
                    <div>Версия: {instance.source_version ?? 'нет данных'}</div>
                    <div>
                      Области:{' '}
                      {scopes.length
                        ? scopes
                            .map(({ display_name }) => display_name)
                            .join(', ')
                        : 'Не заданы'}
                    </div>
                    <ConnectionSyncSummary
                      api={api}
                      connection={connection}
                      canReadSync={canReadSync}
                    />
                  </details>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
