import { Link, useLocation } from 'react-router'
import { ReceiptStatusBadge } from '@/entities/receipt'
import type { components, OpenCodes } from '@/shared/api'
import { adminLabels, adminLinks, contractLabel } from '@/shared/config'
import { EventJournal, DataTable, StatusTime } from '@/shared/ui'

type ReceiptSummary = OpenCodes<components['schemas']['ReceiptSummary']>

export function ReceiptJournalTable({
  receipts,
}: {
  receipts: readonly ReceiptSummary[]
}) {
  const location = useLocation()
  const journalState: unknown = location.state
  return (
    <EventJournal
      id="receipts"
      label="Приём пакетов на странице"
      disclosure="Таблица пакетов"
      entries={receipts.map((r) => ({
        id: r.id,
        at: r.received_at,
        state: contractLabel(adminLabels.receiptStatus, r.status),
        ...(r.status === 'rejected'
          ? { tone: 'issue' }
          : r.status === 'partial'
            ? { tone: 'partial' }
            : r.status === 'duplicate'
              ? { tone: 'muted' }
              : {}),
        title: [
          contractLabel(adminLabels.receiptChannel, r.channel),
          r.schema_id,
          r.schema_version,
        ]
          .filter(Boolean)
          .join(' · '),
        note: (
          <>
            Принято {r.accepted_count} из {r.record_count} · Отклонено{' '}
            {r.rejected_count} ·{' '}
            <Link
              to={adminLinks.receipt(r.id)}
              state={{ journalSearch: location.search, journalState }}
            >
              Открыть квитанцию
            </Link>
          </>
        ),
      }))}
    >
      <DataTable label="Пакеты в журнале приёма">
        <thead>
          <tr>
            <th scope="col">Квитанция</th>
            <th scope="col" aria-sort="descending">
              Время приёма
            </th>
            <th scope="col">Канал</th>
            <th scope="col">Статус</th>
            <th scope="col">Схема</th>
            <th scope="col">Записей</th>
            <th scope="col">Принято</th>
            <th scope="col">Отклонено</th>
          </tr>
        </thead>
        <tbody>
          {receipts.map((receipt) => (
            <tr key={receipt.id}>
              <th scope="row">
                <Link
                  to={adminLinks.receipt(receipt.id)}
                  state={{
                    journalSearch: location.search,
                    journalState,
                  }}
                >
                  {receipt.id}
                </Link>
              </th>
              <td>
                <StatusTime value={receipt.received_at} />
              </td>
              <td>
                {contractLabel(adminLabels.receiptChannel, receipt.channel)}
              </td>
              <td>
                <ReceiptStatusBadge status={receipt.status} />
              </td>
              <td>
                {[receipt.schema_id, receipt.schema_version]
                  .filter(Boolean)
                  .join(' · ') || 'Не указана'}
              </td>
              <td>{receipt.record_count}</td>
              <td>
                {receipt.accepted_count}
                {receipt.record_count > 0 && (
                  <meter
                    className="cp-receipt-journal__coverage"
                    aria-label={
                      String(receipt.accepted_count) +
                      ' из ' +
                      String(receipt.record_count) +
                      ' записей принято'
                    }
                    min={0}
                    max={receipt.record_count}
                    value={receipt.accepted_count}
                  />
                )}
              </td>
              <td>{receipt.rejected_count}</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </EventJournal>
  )
}
