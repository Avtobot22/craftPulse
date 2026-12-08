import { ProjectCITime } from './project-ci-time'
import { HistoryReview } from './history-review'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { listProjectTimeline } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import type { ScopeLink } from '../model/operations'
import { SingleSelect } from '@/shared/ui'

const series = [
  ['tasks', 'Задачи', 'task'],
  ['merge_requests', 'Ревью', 'merge_request'],
  ['ci', 'CI', 'pipeline'],
  ['documents', 'Документы', 'document'],
] as const

function monthOffset(month: string, offset: number) {
  const d = new Date(month + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + offset)
  return d.toISOString()
}

export function ProjectHistory({
  api,
  project,
  link,
  canReadCI = false,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
  canReadCI?: boolean
}) {
  const client = useQueryClient()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const today = new Date()
  const latest = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1),
  )
    .toISOString()
    .slice(0, 7)
  const raw = search.get('history_end') ?? latest
  const month =
    /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(raw) && raw <= latest ? raw : latest
  const rawCount = Number(search.get('history_months'))
  const count = [1, 3, 12].includes(rawCount) ? rawCount : 12
  const [open, setOpen] = useState(search.has('history_end'))
  const [editing, setEditing] = useState(month)
  const [duration, setDuration] = useState(count)
  const reviewMonth = search.get('history_focus')
  const history = useQuery({
    queryKey: ['projects', 'calendar', project, month, count],
    enabled: open,
    queryFn: async ({ signal }) => {
      const rows = []
      for (let offset = 1 - count; offset <= 0; offset++) {
        signal.throwIfAborted()
        const from = monthOffset(month, offset),
          to = monthOffset(month, offset + 1)
        const page = await client.query(
          listProjectTimeline(api, project, {
            from,
            to,
            limit: 1,
            activity: true,
          }),
        )
        const sum = (field: (typeof series)[number][0]) =>
          page.activity?.reduce((n, w) => n + w[field], 0)
        rows.push({
          from,
          to,
          month: from.slice(0, 7),
          totals: series.map(([field]) => sum(field)),
        })
      }
      return rows
    },
  })
  return (
    <section
      className="cp-ops__panel cp-ops__activity"
      aria-label="История по месяцам"
    >
      <details
        open={open}
        onToggle={(e) => {
          setOpen(e.currentTarget.open)
        }}
      >
        <summary>История по месяцам</summary>
        <form
          className="cp-ops__series"
          onSubmit={(e) => {
            e.preventDefault()
            const next = new URLSearchParams(search)
            next.set('history_end', editing)
            next.set('history_months', String(duration))
            next.delete('history_focus')
            void navigate({
              pathname: location.pathname,
              search: next.toString(),
              hash: location.hash,
            })
          }}
        >
          <label>
            Период{' '}
            <SingleSelect
              value={duration}
              onValueChange={(value) => {
                setDuration(Number(value))
              }}
              options={[
                { value: 1, content: 'Месяц' },
                { value: 3, content: 'Три месяца' },
                { value: 12, content: 'Год' },
              ]}
            />
          </label>
          <label>
            По месяц включительно{' '}
            <input
              type="month"
              required
              max={latest}
              value={editing}
              onChange={(e) => {
                setEditing(e.target.value)
              }}
            />
          </label>
          <button type="submit">Показать</button>
        </form>
        <p>
          События доступных источников по времени события, UTC. Выберите число,
          чтобы открыть записи этого месяца. Ноль означает, что за период не
          получено событий.
        </p>
        {history.isFetching ? (
          <p role="status">Загружаем историю…</p>
        ) : history.isError ? (
          <p role="alert">Не удалось загрузить историю выбранного периода.</p>
        ) : (
          history.data && (
            <div className="cp-project-history">
              <table aria-label="События по месяцам">
                <thead>
                  <tr>
                    <th>Месяц</th>
                    {series.map(([key, label]) => (
                      <th key={key}>{label}</th>
                    ))}
                    <th>Разбор месяца</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.map((row) => (
                    <tr key={row.from}>
                      <th>{row.month}</th>
                      {series.map(([key, label, filter], index) => (
                        <td key={key}>
                          {row.totals[index] === undefined ? (
                            'Нет измерения'
                          ) : (
                            <Link
                              aria-label={
                                label +
                                ' · ' +
                                row.month +
                                ' · ' +
                                String(row.totals[index])
                              }
                              to={link(routePaths.projectTimeline, {
                                from: row.from,
                                to: row.to,
                                object_kind: filter,
                              })}
                            >
                              {row.totals[index]}
                            </Link>
                          )}
                        </td>
                      ))}
                      <td>
                        <button
                          type="button"
                          disabled={
                            !row.totals[1] && !(canReadCI && row.totals[2])
                          }
                          onClick={() => {
                            const next = new URLSearchParams(search)
                            next.set('history_focus', row.month)
                            next.set('history_end', month)
                            next.set('history_months', String(count))
                            void navigate({
                              pathname: location.pathname,
                              search: next.toString(),
                              hash: location.hash,
                            })
                          }}
                        >
                          Разобрать {row.month}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Всего событий</th>
                    {series.map(([key], i) => (
                      <td key={key}>
                        {history.data.every((r) => r.totals[i] !== undefined)
                          ? history.data.reduce(
                              (n, r) => n + (r.totals[i] ?? 0),
                              0,
                            )
                          : 'Нет измерения'}
                      </td>
                    ))}
                    <td />
                  </tr>
                </tfoot>
              </table>
              {reviewMonth &&
                history.data.some((r) => r.month === reviewMonth) && (
                  <>
                    <HistoryReview
                      key={reviewMonth}
                      api={api}
                      project={project}
                      link={link}
                      from={monthOffset(reviewMonth, 0)}
                      to={monthOffset(reviewMonth, 1)}
                    />
                    {canReadCI && (
                      <ProjectCITime
                        api={api}
                        project={project}
                        link={link}
                        selectedPeriod={{
                          from: monthOffset(reviewMonth, 0),
                          to: monthOffset(reviewMonth, 1),
                        }}
                      />
                    )}
                  </>
                )}
            </div>
          )
        )}
      </details>
    </section>
  )
}
