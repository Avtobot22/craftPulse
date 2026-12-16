import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@gravity-ui/uikit'
import { useQueries } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { isUnavailableError, listProjectTimeline } from '@/shared/api'
import type { ApiClient, ProjectTimelinePageData } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  CalendarField,
  ErrorState,
  FormField,
  SingleSelect,
  EmptyState,
  SectionTitle,
} from '@/shared/ui'
import type { ScopeLink } from '../model/operations'
import { HistoryReview } from './history-review'
import { ProjectCITime } from './project-ci-time'

export const activitySeries = [
  {
    key: 'tasks',
    label: 'События задач',
    filter: 'task',
    action: 'tasks.read',
  },
  {
    key: 'merge_requests',
    label: 'Ревью',
    filter: 'merge_request',
    action: 'mr.read',
  },
  {
    key: 'ci',
    label: 'Сборки и задания CI',
    filter: 'pipeline',
    action: 'ci.read',
  },
  {
    key: 'documents',
    label: 'Документы',
    filter: 'document',
    action: 'docs.read',
  },
] as const

const seriesProviders = {
  tasks: new Set(['jira_cloud']),
  merge_requests: new Set(['gitlab', 'github']),
  ci: new Set(['gitlab', 'github', 'jenkins']),
  // Timeline source coverage does not include documents.
  documents: new Set([
    'confluence_cloud',
    'confluence_dc',
    'git',
    'gitlab',
    'github',
  ]),
}

export function activityCheckUnavailable(
  page: ProjectTimelinePageData,
  series: keyof typeof seriesProviders,
) {
  return page.access_notes.some((note) => {
    if (
      note.code !== 'access_check_unavailable' &&
      note.code !== 'source_access_lost'
    )
      return false
    const source = page.sources?.find(
      (item) => item.connection_id === note.connection_id,
    )
    return !source || seriesProviders[series].has(source.provider)
  })
}

const monthLabel = new Intl.DateTimeFormat('ru-RU', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

function monthOffset(month: string, offset: number) {
  const d = new Date(month + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + offset)
  return d.toISOString()
}

export function ProjectHistory({
  api,
  project,
  link,
  actions,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
  actions: readonly string[]
}) {
  const [search, setSearch] = useSearchParams()
  const open = search.has('history_end')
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
  const selectedSeries = search.get('history_series')
  const picked =
    activitySeries.find(
      ({ key, action }) => key === selectedSeries && actions.includes(action),
    ) ?? activitySeries.find(({ action }) => actions.includes(action))
  const requiredProviders =
    picked && picked.key !== 'documents'
      ? seriesProviders[picked.key]
      : undefined
  const intervals = Array.from({ length: count }, (_value, index) => {
    const offset = index + 1 - count
    return {
      from: monthOffset(month, offset),
      to: monthOffset(month, offset + 1),
    }
  })
  const history = useQueries({
    queries: intervals.map((period) => ({
      ...listProjectTimeline(api, project, {
        ...period,
        limit: 1,
        activity: true,
      }),
      enabled: open && Boolean(picked),
    })),
  })
  const rows = intervals.map((interval, index) => {
    const query = history[index]
    const page = query?.isError ? undefined : query?.data
    const eventCount =
      picked && page?.activity?.length
        ? page.activity.reduce((total, week) => total + week[picked.key], 0)
        : undefined
    // Jira coverage describes tasks. Repository coverage can combine review and CI.
    const sources = page?.sources?.filter(({ provider }) =>
      requiredProviders?.has(provider),
    )
    const coversMonth = sources?.length
      ? sources.every(
          ({ completeness, history_from }) =>
            completeness === 'complete' &&
            (history_from === null ||
              Date.parse(history_from) <= Date.parse(interval.from)),
        )
      : false
    return {
      ...interval,
      pending: open && query?.isPending,
      denied: isUnavailableError(query?.error),
      error: query?.isError === true && !isUnavailableError(query.error),
      restricted: page?.access_limited,
      partial: page?.sources?.some(
        (source) =>
          source.completeness !== 'complete' ||
          (source.history_from &&
            Date.parse(source.history_from) > Date.parse(interval.from)),
      ),
      value:
        (page && picked && activityCheckUnavailable(page, picked.key)) ||
        (eventCount === 0 && !coversMonth)
          ? undefined
          : eventCount,
    }
  })
  const maximum = Math.max(1, ...rows.map(({ value }) => value ?? 0))
  const detailMonth =
    search.get('history_focus') ?? (count === 1 ? month : null)
  const detail = rows.find(({ from }) => from.slice(0, 7) === detailMonth)

  function setPeriod(end: string, length: string) {
    const next = new URLSearchParams(search)
    next.set('history_end', end)
    next.set('history_months', length)
    next.delete('history_focus')
    setSearch(next)
  }

  return (
    <section
      className="cp-ops__panel cp-ops__activity"
      id="project-monthly-history"
      aria-label="История по месяцам"
    >
      <header>
        <SectionTitle>История по месяцам</SectionTitle>
        {!open ? (
          <Button
            view="outlined"
            onClick={() => {
              setPeriod(month, String(count))
            }}
          >
            Открыть историю
          </Button>
        ) : (
          <form
            key={month + ':' + String(count)}
            className="cp-history__filters"
            onSubmit={(event) => {
              event.preventDefault()
              const form = new FormData(event.currentTarget)
              const end = form.get('month')
              const duration = form.get('duration')
              if (typeof end === 'string' && typeof duration === 'string') {
                setPeriod(end, duration)
              }
            }}
          >
            <FormField label="Месяцы">
              {(id) => (
                <SingleSelect
                  id={id}
                  name="duration"
                  defaultValue={count}
                  options={[
                    { value: 1, content: 'Один месяц' },
                    { value: 3, content: 'Три месяца' },
                    { value: 12, content: 'Год' },
                  ]}
                />
              )}
            </FormField>
            <FormField label="По месяц включительно">
              {(id) => (
                <CalendarField
                  id={id}
                  name="month"
                  kind="month"
                  required
                  min="1000-01"
                  max={latest}
                  defaultValue={month}
                />
              )}
            </FormField>
            <Button type="submit" view="outlined">
              Показать
            </Button>
          </form>
        )}
      </header>
      {picked && open && (
        <>
          <div
            className="cp-ops__series cp-history__legend"
            role="group"
            aria-label="Ряды истории"
          >
            {activitySeries.map(({ key, label, action }) => {
              const allowed = actions.includes(action)
              return (
                <Button
                  view="outlined"
                  size="m"
                  type="button"
                  key={key}
                  selected={key === picked.key}
                  disabled={!allowed}
                  onClick={() => {
                    const next = new URLSearchParams(search)
                    next.set('history_series', key)
                    next.set('history_end', month)
                    next.set('history_months', String(count))
                    setSearch(next, { replace: true })
                  }}
                >
                  {label}
                  {!allowed && ' (нет доступа)'}
                </Button>
              )
            })}
          </div>
          <p>События по времени источника</p>
          <div
            className="cp-history__plot"
            role="group"
            aria-label={picked.label + ' по месяцам'}
          >
            {rows.map(
              ({
                from,
                to,
                pending,
                denied,
                error,
                partial,
                restricted,
                value,
              }) => {
                const label = monthLabel.format(new Date(from))
                const display = denied
                  ? 'Нет доступа'
                  : pending
                    ? 'Загрузка'
                    : error
                      ? 'Ошибка чтения'
                      : value === undefined
                        ? 'Нет измерения'
                        : value.toLocaleString('ru-RU')
                const showDataWarning = partial === true || restricted === true
                const description =
                  picked.label +
                  ', ' +
                  label +
                  ', ' +
                  display +
                  (partial ? ', частичные данные' : '') +
                  (restricted ? ', доступ ограничен' : '')
                return (
                  <div className="cp-history__month" key={from}>
                    {value === undefined ? (
                      <span className="cp-history__point" title={description}>
                        {display}
                      </span>
                    ) : (
                      <Link
                        className="cp-history__point"
                        aria-label={description}
                        title={description}
                        to={link(routePaths.projectTimeline, {
                          from,
                          to,
                          object_kind: picked.filter,
                        })}
                      >
                        <strong>
                          {display}
                          {showDataWarning && ' *'}
                        </strong>
                        <span
                          className="cp-history__bar"
                          style={{
                            height: (132 * value) / maximum,
                          }}
                          aria-hidden="true"
                        />
                      </Link>
                    )}
                    <time dateTime={from.slice(0, 7)}>{label}</time>
                  </div>
                )
              },
            )}
          </div>
          {rows.some(({ partial }) => partial) && (
            <p>* История источников неполная.</p>
          )}
          {rows.some(({ restricted }) => restricted) && (
            <p>* Доступ к части событий ограничен.</p>
          )}
          {rows.some(({ error }) => error) && (
            <ErrorState
              reason="Не удалось загрузить часть месяцев"
              onRetry={() => {
                history.forEach((query, index) => {
                  if (rows[index]?.error) void query.refetch()
                })
              }}
            />
          )}
          {detail && !detail.denied && (
            <>
              {picked.key === 'merge_requests' && (
                <MonthDetails
                  key={'review-' + detail.from}
                  label="Ожидание ревью за месяц"
                >
                  <HistoryReview
                    api={api}
                    project={project}
                    link={link}
                    from={detail.from}
                    to={detail.to}
                  />
                </MonthDetails>
              )}
              {picked.key === 'ci' && (
                <MonthDetails
                  key={'ci-' + detail.from}
                  label="Время сборок за месяц"
                >
                  <ProjectCITime
                    api={api}
                    project={project}
                    link={link}
                    selectedPeriod={detail}
                  />
                </MonthDetails>
              )}
            </>
          )}
        </>
      )}
      {!picked && <EmptyState title="Нет доступа к истории проекта." />}
    </section>
  )
}

function MonthDetails({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details
      onToggle={({ currentTarget }) => {
        setExpanded(currentTarget.open)
      }}
    >
      <summary>{label}</summary>
      {expanded && children}
    </details>
  )
}
