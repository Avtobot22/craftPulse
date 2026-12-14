import { Link } from 'react-router'
import type { ApiClient } from '@/shared/api'
import { adminLinks } from '@/shared/config'
import { EventJournal, StatusTime } from '@/shared/ui'
import { isResolution, resolutions } from '../model/conflict-resolution'
import type { IngestConflict } from '../model/conflict-resolution'
import { ConflictResolution } from './conflict-resolution'

function ReceiptLink({ id, recordNo }: { id: string; recordNo: number }) {
  return (
    <>
      <Link to={adminLinks.receipt(id)}>{id}</Link>
      <div>Запись № {recordNo}</div>
    </>
  )
}

export function IngestConflictsTable({
  api,
  conflicts,
  canResolve,
}: {
  api: ApiClient
  conflicts: readonly IngestConflict[]
  canResolve: boolean
}) {
  const table = (
    <div
      className="cp-surface cp-ingest-conflicts__scroll"
      role="region"
      aria-label="Таблица конфликтов приёма"
      tabIndex={0}
    >
      <table aria-label="Конфликты приёма">
        <thead>
          <tr>
            <th scope="col">Исходные координаты</th>
            <th scope="col">Обнаружен</th>
            <th scope="col">Новая запись</th>
            <th scope="col">Принятая запись</th>
            <th scope="col">Статус</th>
            <th scope="col">Решение</th>
          </tr>
        </thead>
        <tbody>
          {conflicts.map((conflict) => (
            <ConflictRow
              key={conflict.id}
              api={api}
              conflict={conflict}
              canResolve={canResolve}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
  // The open queue has inline resolution forms. Keep those directly available.
  if (!conflicts.every((c) => c.status === 'resolved')) return table
  return (
    <EventJournal
      id="resolved-conflicts"
      label="Решённые конфликты по времени обнаружения"
      disclosure="Таблица конфликтов"
      entries={conflicts.map((c) => ({
        id: c.id,
        at: c.detected_at,
        state:
          c.resolution && isResolution(c.resolution)
            ? resolutions[c.resolution].label
            : 'Решение неизвестно',
        title: c.native_key,
        note: (
          <Link to={adminLinks.receipt(c.receipt_id)}>
            Квитанция новой записи № {c.record_no}
          </Link>
        ),
      }))}
    >
      {table}
    </EventJournal>
  )
}

function ConflictRow({
  api,
  conflict,
  canResolve,
}: {
  api: ApiClient
  conflict: IngestConflict
  canResolve: boolean
}) {
  return (
    <tr>
      <th scope="row">
        <code>{conflict.native_key}</code>
      </th>
      <td>
        <StatusTime value={conflict.detected_at} />
      </td>
      <td>
        <ReceiptLink id={conflict.receipt_id} recordNo={conflict.record_no} />
      </td>
      <td>
        <ReceiptLink
          id={conflict.existing_receipt_id}
          recordNo={conflict.existing_record_no}
        />
      </td>
      <ConflictResolution
        api={api}
        conflict={conflict}
        canResolve={canResolve}
      />
    </tr>
  )
}
