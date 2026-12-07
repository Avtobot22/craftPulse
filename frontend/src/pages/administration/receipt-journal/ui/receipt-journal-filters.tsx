import { useQuery } from '@tanstack/react-query'
import { allConnections, allProjects } from '@/shared/api'
import type { ApiClient, ReceiptListParams } from '@/shared/api'
import { adminLabels, readTechnicalId } from '@/shared/config'
import { SingleSelect } from '@/shared/ui'

const channels = ['sync', 'ci', 'import'] as const
const statuses = [
  'quarantined',
  'accepted',
  'partial',
  'rejected',
  'duplicate',
] as const

export function readJournalFilters(search: URLSearchParams): ReceiptListParams {
  const channel = channels.find((code) => code === search.get('channel'))
  const status = statuses.find((code) => code === search.get('status'))
  const connection_id = readTechnicalId(search.get('connection_id'))
  const project_id = readTechnicalId(search.get('project_id'))
  return {
    ...(channel ? { channel } : {}),
    ...(status ? { status } : {}),
    ...(connection_id ? { connection_id } : {}),
    ...(project_id ? { project_id } : {}),
  }
}

function ReceiptScopeOptions({
  label,
  all,
  value,
  entries,
  pending,
  failed,
  onChange,
}: {
  label: string
  all: string
  value: string | undefined
  entries: readonly { id: string; name: string }[]
  pending: boolean
  failed: boolean
  onChange: (value: string) => void
}) {
  return (
    <div>
      <label>
        {label}
        <SingleSelect
          value={value ?? ''}
          onValueChange={(value) => {
            onChange(value)
          }}
          options={[
            { value: '', content: all },
            ...(value && !entries.some(({ id }) => id === value)
              ? [{ value: value, content: value }]
              : []),
            ...entries.map(({ id, name }) => ({ value: id, content: name })),
          ]}
        />
      </label>
      {pending && <small role="status">Загружаются варианты</small>}
      {failed && <small role="status">Варианты недоступны</small>}
    </div>
  )
}

export function ReceiptJournalFilters({
  api,
  actions,
  identity,
  filters,
  onChange,
}: {
  api: ApiClient
  actions: readonly string[]
  identity: string
  filters: ReceiptListParams
  onChange: (name: string, value: string) => void
}) {
  const canReadConnections = actions.includes('connections.manage')
  const canReadProjects = actions.includes('org.read')
  const connections = useQuery({
    ...allConnections(api),
    enabled: canReadConnections,
  })
  const projects = useQuery({
    ...allProjects(api, identity),
    enabled: canReadProjects,
  })

  return (
    <div className="cp-filter-panel cp-receipt-journal__filters">
      <label>
        Канал
        <SingleSelect
          value={filters.channel ?? ''}
          onValueChange={(value) => {
            onChange('channel', value)
          }}
          options={[
            { value: '', content: 'Все каналы' },
            ...channels.map((code) => ({
              value: code,
              content: adminLabels.receiptChannel[code],
            })),
          ]}
        />
      </label>
      <label>
        Статус пакета
        <SingleSelect
          value={filters.status ?? ''}
          onValueChange={(value) => {
            onChange('status', value)
          }}
          options={[
            { value: '', content: 'Все статусы' },
            ...statuses.map((code) => ({
              value: code,
              content: adminLabels.receiptStatus[code],
            })),
          ]}
        />
      </label>
      <ReceiptScopeOptions
        label="Подключение"
        all="Все подключения"
        value={filters.connection_id}
        entries={
          canReadConnections && !connections.isError
            ? (connections.data ?? [])
            : []
        }
        pending={canReadConnections && connections.isPending}
        failed={!canReadConnections || connections.isError}
        onChange={(value) => {
          onChange('connection_id', value)
        }}
      />
      <ReceiptScopeOptions
        label="Проект"
        all="Все проекты"
        value={filters.project_id}
        entries={
          canReadProjects && !projects.isError ? (projects.data ?? []) : []
        }
        pending={canReadProjects && projects.isPending}
        failed={!canReadProjects || projects.isError}
        onChange={(value) => {
          onChange('project_id', value)
        }}
      />
    </div>
  )
}
