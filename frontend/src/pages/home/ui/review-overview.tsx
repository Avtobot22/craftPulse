import { useState } from 'react'
import { generatePath, Link } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import { reviewDuration } from '@/entities/merge-request'
import type { OpenCodes, components } from '@/shared/api'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'
import { Distribution, FactBar, EmptyState } from '@/shared/ui'
import type { ScopeLink } from '../model/operations'
import { PreviewList } from './preview-list'
import './review-overview.css'

type Page = OpenCodes<components['schemas']['MergeRequestPage']>
type Request = Page['data'][number]
export function RequestInfo({
  mr,
  link,
  compact = false,
  classic = false,
}: {
  mr: Request
  link: ScopeLink
  classic?: boolean
  compact?: boolean
}) {
  const prefix =
    mr.source_url && URL.parse(mr.source_url)?.pathname.includes('/pull/')
      ? '#'
      : '!'
  const to = link(generatePath(routePaths.mergeRequestSummary, { mr: mr.id }), {
    head_sha: mr.head_sha,
  })
  const number = mr.iid == null ? null : prefix + String(mr.iid)
  const details = [mr.area.display_name, mr.author.display_name]
  if (classic)
    return (
      <div>
        <Link to={to}>
          {[number, mr.title].filter(Boolean).join(' ') || 'Сводка изменения'}
        </Link>
        <small>{details.filter(Boolean).join(', ')}</small>
      </div>
    )
  const title = mr.title ?? 'Запрос на слияние'
  return (
    <div className="cp-request" data-compact={compact}>
      <Link title={title} to={to}>
        {number && <b>{number}</b>}
        <span>{title}</span>
      </Link>
      <div>
        {[
          ...details,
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
  { label: 'Больше 14 дней', tone: 'issue', min: 15 },
  { label: '8–14 дней', tone: undefined, min: 8 },
  { label: 'До 7 дней', tone: 'muted', min: 0 },
  { label: 'Дата неизвестна', tone: 'unknown', min: -1 },
] as const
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
      <Distribution
        label="Возраст запросов"
        selected={picked.min}
        parts={bands
          .filter((b) => b.min !== -1 || b.rows.length > 0)
          .map((b) => ({
            key: b.min,
            label: b.label,
            count: b.rows.length,
            tone: b.tone,
          }))}
        onSelect={select}
      />
      <PreviewList
        key={picked.min}
        className="cp-age__list"
        items={picked.rows}
        limit={3}
        label={picked.label}
      >
        {({ mr, days }) => (
          <div role="listitem" key={mr.id}>
            <RequestInfo mr={mr} link={link} compact />
            <span>
              {days < 0 ? '—' : days === 0 ? '< 1 д' : String(days) + ' д'}
            </span>
          </div>
        )}
      </PreviewList>
    </div>
  )
}

export function Wait({ mr, max }: { mr: Request; max: number }) {
  const w = mr.review_wait
  if (!w || w.wait_seconds < 0) return <small>Длительность неизвестна</small>
  const precise = reviewDuration(w.wait_seconds)
  return (
    <div className="cp-queue__wait">
      <details>
        <summary>
          <b>{reviewDuration(w.wait_seconds, 2)}</b>{' '}
          {w.fallback_open ? 'от открытия' : 'от готовности'}
        </summary>
        <span>
          {precise} · с <ActivityTime instant={w.since} />
        </span>
      </details>
      <FactBar
        value={w.wait_seconds}
        maximum={max}
        kind="relative"
        label={'Ожидание · ' + precise}
      />
    </div>
  )
}
