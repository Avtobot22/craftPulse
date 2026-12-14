import { useQuery, useQueryClient } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { listProjectTimeline } from '@/shared/api'
import type { ApiClient, TimelineEvent } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { EventJournal, DataTable } from '@/shared/ui'
import type { ScopeLink } from '../model/operations'
import { reviewHistory } from '../model/history-review'

const formatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
export function HistoryReview({
  api,
  project,
  from,
  to,
  link,
}: {
  api: ApiClient
  project: string
  from: string
  to: string
  link: ScopeLink
}) {
  const client = useQueryClient()
  const query = useQuery({
    queryKey: ['projects', 'calendar-review', project, from, to],
    queryFn: async ({ signal }) => {
      const events: TimelineEvent[] = []
      let cursor: string | undefined
      do {
        signal.throwIfAborted()
        const result = await client.query(
          listProjectTimeline(api, project, {
            from,
            to,
            object_kind: 'merge_request',
            limit: 100,
            ...(cursor && { cursor }),
          }),
        )
        events.push(...result.data)
        cursor = result.next_cursor ?? undefined
        if (cursor && events.length >= 2500) return null
      } while (cursor)
      return reviewHistory(events, to)
    },
  })
  const stats = query.data
  return (
    <section aria-label="Ожидание ревью за месяц">
      <h3>Ожидание ревью за {from.slice(0, 7)}</h3>
      <p>
        В выборку входят MR с отметкой готовности в этом месяце. Ожидание
        заканчивается при ревью, одобрении, возврате в черновик, закрытии или
        слиянии. Время указано в UTC.
      </p>
      {query.isPending ? (
        <p role="status">Загружаем события ревью…</p>
      ) : query.isError ? (
        <p role="alert">Не удалось загрузить события ревью.</p>
      ) : !stats ? (
        <p>
          В месяце более 2 500 событий. Для разбора выберите меньший интервал в
          ленте.
        </p>
      ) : (
        <>
          <p>
            Готовы к ревью: {stats.ready}. Получили ревью в этом месяце:{' '}
            {stats.reviewed}. Медиана ожидания среди них:{' '}
            {stats.median === null
              ? 'нет измерения'
              : new Intl.NumberFormat('ru-RU', {
                  maximumFractionDigits: 1,
                }).format(stats.median) + ' ч'}
            .
          </p>
          <p>
            Максимальная очередь этой выборки: {stats.peak}
            {stats.peak > 0 ? ' MR на ' + formatter.format(stats.peakAt) : ''}.
          </p>
          {stats.peak > 0 && (
            <EventJournal
              id={'peak-' + from}
              label="Когда MR в пиковой очереди стали готовы к ревью"
              disclosure="Таблица MR в максимальной очереди"
              entries={stats.atPeak.map((w) => ({
                id: w.id,
                at: new Date(w.since).toISOString(),
                title: w.name,
                state: w.review
                  ? 'Получили ревью в месяце'
                  : 'Нет события ревью в месяце',
                ...(w.review ? {} : { tone: 'muted' }),
                note: (
                  <Link
                    to={link(
                      generatePath(routePaths.mergeRequestSummary, {
                        mr: w.id,
                      }),
                    )}
                  >
                    Открыть MR
                  </Link>
                ),
              }))}
            >
              <DataTable label="MR в максимальной очереди" bounded>
                <thead>
                  <tr>
                    <th>Изменение</th>
                    <th>Готово</th>
                    <th>Назначен ревьюер</th>
                    <th>Первое ревью</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.atPeak.map((w) => (
                    <tr key={w.id}>
                      <th>
                        <Link
                          to={link(
                            generatePath(routePaths.mergeRequestSummary, {
                              mr: w.id,
                            }),
                          )}
                        >
                          {w.name}
                        </Link>
                      </th>
                      <td>{formatter.format(w.since)}</td>
                      <td>
                        {w.assigned
                          ? formatter.format(Date.parse(w.assigned))
                          : 'Нет события'}
                      </td>
                      <td>
                        {w.review
                          ? formatter.format(Date.parse(w.review))
                          : 'Нет события в месяце'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </EventJournal>
          )}
        </>
      )}
    </section>
  )
}
