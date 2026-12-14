import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { SourceLink, ActivityTime } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { listMergeRequests } from '@/shared/api'
import type { ApiClient, OpenCodes, components } from '@/shared/api'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'
import { EmptyState } from '@/shared/ui'
import type { ScopeLink } from '../model/operations'
import './review-overview.css'

type Page = OpenCodes<components['schemas']['MergeRequestPage']>
type Request = Page['data'][number]
export const groups = {
  no_reviewer: 'Нужен ревьюер',
  awaiting_first_response: 'Нужен первый ответ человека',
}
const kinds = ['no_reviewer', 'awaiting_first_response'] as const
export function waitingQuery(
  api: ApiClient,
  project: string,
  group: keyof typeof groups,
) {
  return {
    ...listMergeRequests(api, {
      project_id: project,
      review_wait: group,
      state: 'open',
      sort: '-wait',
      limit: 5,
    }),
    refetchOnMount: 'always' as const,
  }
}
function RequestInfo({
  mr,
  link,
  compact = false,
}: {
  mr: Request
  link: ScopeLink
  compact?: boolean
}) {
  const prefix =
    mr.source_url && URL.parse(mr.source_url)?.pathname.includes('/pull/')
      ? '#'
      : '!'
  const title = mr.title ?? 'Запрос на слияние'
  return (
    <div className="cp-request" data-compact={compact}>
      <Link
        title={title}
        to={link(generatePath(routePaths.mergeRequestSummary, { mr: mr.id }), {
          head_sha: mr.head_sha,
        })}
      >
        {mr.iid != null && (
          <b>
            {prefix}
            {mr.iid}
          </b>
        )}
        <span>{title}</span>
      </Link>
      <div>
        {[
          mr.area.display_name,
          mr.author.display_name,
          mr.draft && 'Черновик',
          compact &&
            mr.review_wait &&
            contractLabel(contractLabels.reviewWait, mr.review_wait.kind),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
    </div>
  )
}
const ageBands = [
  { label: 'Больше 14 дней', min: 15 },
  { label: '8–14 дней', min: 8 },
  { label: 'До 7 дней', min: 0 },
  { label: 'Дата неизвестна', min: -1 },
]
export function ReviewAge({
  page,
  updated,
  link,
}: {
  page: Page
  updated: number
  link: ScopeLink
}) {
  const [selected, select] = useState<number>()
  const [more, expand] = useState(false)
  const total = page.data.length
  if (!total) return <EmptyState title="Нет доступных открытых запросов." />
  const bands = ageBands.map((b) => ({
    ...b,
    rows: [] as { mr: Request; days: number }[],
  }))
  for (const mr of page.data) {
    const age = updated - Date.parse(mr.opened_at)
    const days =
      Number.isFinite(age) && age >= 0 ? Math.floor(age / 86400000) : -1
    bands.find((b) => days >= b.min)?.rows.push({ mr, days })
  }
  const picked =
    bands.find((b) => b.min === selected && b.rows.length) ??
    bands.find((b) => b.rows.length)
  if (!picked) return null
  const old = bands[0]?.rows.length ?? 0
  const known = total - (bands.at(-1)?.rows.length ?? 0)
  return (
    <div className="cp-age">
      {known > 0 && (
        <div className="cp-age__lead">
          <strong>
            {(old / known).toLocaleString('ru-RU', {
              style: 'percent',
              maximumFractionDigits: 1,
            })}
          </strong>
          <div>
            <b>
              {old} из {known}
            </b>{' '}
            открыты дольше 14 дней
            <small>
              {page.next_cursor
                ? 'Среди загруженных запросов, начиная с самых старых'
                : known < total
                  ? 'Среди запросов с известной датой'
                  : 'С даты открытия запроса'}
            </small>
          </div>
        </div>
      )}
      <div className="cp-age__split" aria-hidden="true">
        {bands.map(
          (b) =>
            b.rows.length > 0 && (
              <i key={b.min} data-age={b.min} style={{ flex: b.rows.length }} />
            ),
        )}
      </div>
      <div
        className="cp-age__filters"
        role="group"
        aria-label="Возраст запросов"
      >
        {bands
          .filter((b) => b.min !== -1 || b.rows.length > 0)
          .map((b) => (
            <button
              key={b.min}
              data-age={b.min}
              type="button"
              disabled={!b.rows.length}
              aria-pressed={b === picked}
              onClick={() => {
                select(b.min)
                expand(false)
              }}
            >
              <i />
              {b.label} <b>{b.rows.length}</b>
            </button>
          ))}
      </div>
      <div className="cp-age__list" role="list" aria-label={picked.label}>
        {picked.rows.slice(0, more ? undefined : 3).map(({ mr, days }) => (
          <div role="listitem" key={mr.id}>
            <RequestInfo mr={mr} link={link} compact />
            <span>
              {days < 0 ? '—' : days === 0 ? '< 1 д' : String(days) + ' д'}
            </span>
          </div>
        ))}
      </div>
      {picked.rows.length > 3 && (
        <button
          type="button"
          className="cp-age__more"
          aria-expanded={more}
          onClick={() => {
            expand(!more)
          }}
        >
          {more
            ? 'Свернуть список'
            : 'Показать ещё ' + String(picked.rows.length - 3)}
        </button>
      )}
    </div>
  )
}

function duration(seconds: number) {
  const units = [
    [Math.floor(seconds / 86400), 'д'],
    [Math.floor(seconds / 3600) % 24, 'ч'],
    [Math.floor(seconds / 60) % 60, 'мин'],
    [Math.floor(seconds) % 60, 'с'],
  ] as const
  return units.filter(([n]) => n > 0).map(([n, u]) => String(n) + ' ' + u)
}
function Wait({ mr, max }: { mr: Request; max: number }) {
  const w = mr.review_wait
  if (!w || w.wait_seconds < 0) return <small>Длительность неизвестна</small>
  const parts = duration(w.wait_seconds)
  return (
    <div className="cp-queue__wait">
      <details>
        <summary>
          <b>{parts.slice(0, 2).join(' ') || '0 с'}</b>{' '}
          {w.fallback_open ? 'от открытия' : 'от готовности'}
        </summary>
        <span>
          {parts.join(' ') || '0 с'} · с <ActivityTime instant={w.since} />
        </span>
      </details>
      {max > 0 && (
        <div className="cp-queue__track" aria-hidden="true">
          <i style={{ width: String((100 * w.wait_seconds) / max) + '%' }} />
        </div>
      )}
    </div>
  )
}
export function ReviewQueues({
  api,
  project,
  link,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
}) {
  const queries = useQueries({
    queries: kinds.map((k) => waitingQuery(api, project, k)),
  })
  const pages = queries.map((q) =>
    q.isError || (q.isFetching && !q.isFetchedAfterMount) ? undefined : q.data,
  )
  const max = Math.max(
    0,
    ...pages.flatMap(
      (p) => p?.data.map((m) => m.review_wait?.wait_seconds ?? 0) ?? [],
    ),
  )
  return (
    <section
      className="cp-ops__panel cp-ops__wide cp-queue"
      aria-label="Что ждёт ревью"
    >
      <h2>Что ждёт ревью</h2>
      <p>
        До пяти самых долгих ожиданий в каждой группе.{' '}
        {max > 0 && <>Общая шкала до {duration(max).join(' ') || '0 с'}.</>}
      </p>
      {kinds.map((kind, i) => {
        const page = pages[i]
        return (
          <section
            key={kind}
            aria-label={groups[kind]}
            className="cp-queue__group"
          >
            <header>
              <h3>
                {groups[kind]}{' '}
                {page && (
                  <span>
                    {page.data.length}
                    {page.next_cursor ? '+' : ''}
                  </span>
                )}
              </h3>
              {page?.next_cursor && (
                <Link
                  to={link(routePaths.mergeRequestQueue, {
                    review_wait: kind,
                    sort: '-wait',
                  })}
                >
                  Открыть всю группу →
                </Link>
              )}
            </header>
            {!page ? (
              <p role="status">
                {queries[i]?.isError
                  ? 'Не удалось загрузить очередь ревью.'
                  : 'Загружаем очередь ревью…'}
              </p>
            ) : (
              <>
                {page.data.length === 0 ? (
                  <EmptyState title="В доступной очереди таких изменений сейчас нет." />
                ) : (
                  <div role="list">
                    {page.data.map((mr) => (
                      <div
                        role="listitem"
                        className="cp-queue__item"
                        key={mr.id}
                      >
                        <RequestInfo mr={mr} link={link} />
                        <Wait mr={mr} max={max} />
                        <div className="cp-queue__action">
                          {mr.source_url && (
                            <SourceLink url={mr.source_url}>
                              {kind === 'no_reviewer'
                                ? 'Назначить ревьюера ↗'
                                : 'Открыть обсуждение ↗'}
                            </SourceLink>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <RestrictedResults
                  access_limited={page.access_limited}
                  access_notes={page.access_notes}
                />
              </>
            )}
          </section>
        )
      })}
    </section>
  )
}
