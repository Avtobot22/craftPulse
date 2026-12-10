import { Alert, Button, Text } from '@gravity-ui/uikit'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import {
  ApiError,
  loadMetricRevision,
  projectTimelinePages,
} from '@/shared/api'
import type {
  ApiClient,
  ProjectTimelineParams,
  TimelineEvent,
} from '@/shared/api'
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  StaleState,
  UnavailableRedirect,
} from '@/shared/ui'
import { objects } from '../model/timeline-search'
import { readTimelineReturn } from '../model/timeline-return'
import { DailyBrief } from './daily-brief'
import { TimelineCoverage, timelineCoverage } from './timeline-coverage'
import { CompletedPipelineRows, TimelineEvents } from './timeline-events'

const timeframe = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})

function TimelineLanes({
  events,
  params,
  partial,
}: {
  events: TimelineEvent[]
  params: ProjectTimelineParams
  partial: boolean
}) {
  const [search] = useSearchParams()
  const start = Date.parse(params.from)
  const end = Date.parse(params.to)
  if (end - start < 3600000) return null
  const windows = Array.from({ length: 6 }, (_, index) => {
    const from = Math.round(start + ((end - start) * index) / 6)
    const to = Math.round(start + ((end - start) * (index + 1)) / 6)
    const counts = new Map<string, number>()
    for (const event of events) {
      const time = Date.parse(event.event_time)
      if (time < from || time >= to) continue
      const kind =
        event.object.kind === 'attempt' ? 'pipeline' : event.object.kind
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
    return { from, to, counts }
  })
  const lanes = Object.entries(objects).filter(
    ([kind]) => !params.object_kind || params.object_kind === kind,
  )
  return (
    <DataTable
      className="cp-timeline__lanes"
      label="События на общей оси времени"
      bounded
    >
      <caption>
        События по времени UTC{partial ? ' · по загруженным страницам' : ''}.
        Выберите интервал, чтобы отфильтровать ленту.
      </caption>
      <thead>
        <tr>
          <th scope="col">Вид</th>
          {windows.map(({ from, to }) => (
            <th scope="col" key={from}>
              <time dateTime={new Date(from).toISOString()}>
                {timeframe.format(from)}
              </time>
              <small>до {timeframe.format(to)}</small>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lanes.map(([kind, label]) => (
          <tr key={kind}>
            <th scope="row">{label}</th>
            {windows.map(({ from, to, counts }) => {
              const count = counts.get(kind) ?? 0
              const query = new URLSearchParams(search)
              query.delete('date')
              query.delete('cursor')
              query.set('from', new Date(from).toISOString())
              query.set('to', new Date(to).toISOString())
              query.set('object_kind', kind)
              return (
                <td key={from} data-has-events={count > 0}>
                  {count > 0 ? (
                    <Link
                      to={{ search: query.toString() }}
                      aria-label={
                        label +
                        ' · ' +
                        timeframe.format(from) +
                        ' · ' +
                        String(count)
                      }
                    >
                      {count}
                    </Link>
                  ) : partial ? (
                    '—'
                  ) : (
                    0
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

export function TimelineResults({
  api,
  projectId,
  params,
  canReadRevision,
  canReadCI,
}: {
  api: ApiClient
  projectId: string
  params: ProjectTimelineParams
  canReadRevision: boolean
  canReadCI: boolean
}) {
  const query = useInfiniteQuery({
    ...projectTimelinePages(api, projectId, params),
    refetchOnMount: 'always',
  })
  const returnPosition = readTimelineReturn(useLocation().state)
  const pageCount = query.data?.pages.length ?? 0
  const { fetchNextPage, isFetching } = query
  const restoringPages =
    query.hasNextPage &&
    !query.isError &&
    pageCount < (returnPosition?.pageCount ?? 1)
  useEffect(() => {
    if (restoringPages && !isFetching) {
      void fetchNextPage({ cancelRefetch: false })
    }
  }, [fetchNextPage, isFetching, pageCount, restoringPages])
  const revisionId = params.revision_id ?? ''
  const revision = useQuery({
    queryKey: ['projects', 'timeline-revision', revisionId],
    queryFn: ({ signal }) => loadMetricRevision(api, revisionId, signal),
    enabled: canReadRevision && revisionId !== '',
    refetchOnMount: 'always',
  })

  const error = query.error instanceof ApiError ? query.error : null
  if (error?.kind === 'not-found' || error?.kind === 'forbidden') {
    return <UnavailableRedirect error={error} />
  }
  if (
    query.isPending ||
    (isFetching && !query.isFetchedAfterMount) ||
    restoringPages
  ) {
    return <LoadingState />
  }

  const stale =
    query.isError &&
    !query.isFetchNextPageError &&
    (error?.kind === 'network' || (error?.problem?.status ?? 0) >= 500)
  const page =
    query.isError && !query.isFetchNextPageError && !stale
      ? undefined
      : query.data?.pages[0]
  const correlationId = error?.problem?.correlation_id
  const snapshotAt = query.dataUpdatedAt
    ? new Date(query.dataUpdatedAt).toISOString()
    : ''
  const failure = query.isError && (
    <ErrorState
      reason={
        query.isFetchNextPageError
          ? 'Не удалось загрузить следующие события'
          : 'Не удалось загрузить таймлайн'
      }
      {...(correlationId ? { correlationId } : {})}
      {...(snapshotAt ? { lastSuccess: snapshotAt } : {})}
      retrying={query.isFetching}
      onRetry={() => {
        if (query.isFetchNextPageError)
          void query.fetchNextPage({ cancelRefetch: false })
        else void query.refetch()
      }}
    />
  )
  if (!page) return failure

  const events = query.data?.pages.flatMap(({ data }) => data) ?? []
  const completion = params.pipeline_outcome
  const limited =
    query.data?.pages.some(
      ({ access_limited, access_notes }) =>
        access_limited || access_notes.length > 0,
    ) ?? false
  const { historyMissing, historyUncertain, noSources } = timelineCoverage(
    page,
    params.from,
  )
  const emptyTitle = historyMissing
    ? 'История за выбранный период не загружена'
    : historyUncertain
      ? 'Полнота истории за выбранный период неизвестна'
      : limited
        ? 'Нет доступных событий за выбранный период'
        : noSources
          ? 'Источники проекта не настроены'
          : completion
            ? 'Нет сборок с выбранным исходом за этот период'
            : params.daily
              ? 'За этот день нет изменений для дейли'
              : 'Нет событий за выбранный период'
  const snapshot =
    canReadRevision && revision.isSuccess && revision.isFetchedAfterMount
      ? revision.data
      : undefined
  const results = (
    <>
      {revisionId && (
        <Alert
          theme="info"
          title="Срез знания по ревизии"
          message={
            snapshot ? (
              <>
                Дата ревизии: <ActivityTime instant={snapshot.as_of} />
              </>
            ) : canReadRevision && revision.isFetching ? (
              'Загрузка даты ревизии'
            ) : (
              'Дата ревизии недоступна'
            )
          }
        />
      )}
      <TimelineCoverage page={page} from={params.from} to={params.to} />
      <RestrictedResults access_limited={limited} />
      {events.length > 0 && !params.daily && !completion && (
        <TimelineLanes
          events={events}
          params={params}
          partial={
            query.hasNextPage ||
            !!params.cursor ||
            limited ||
            historyMissing ||
            historyUncertain
          }
        />
      )}
      <section
        className="cp-timeline__results"
        aria-labelledby="timeline-results"
      >
        <Text as="h2" variant="header-2" id="timeline-results" tabIndex={-1}>
          {params.daily
            ? 'Изменения плана и проверок'
            : completion
              ? 'Завершённые сборки'
              : 'События'}
        </Text>
        {params.daily && (
          <p>
            До трёх изменений за день UTC. Сначала сбои проверок и изменения
            связей, сроков и ответственных за ревью.
          </p>
        )}
        {events.length > 0 && (
          <Text as="p" role="status" color="secondary">
            Получено: {events.length}
          </Text>
        )}
        {events.length ? (
          params.daily ? (
            <DailyBrief
              events={events}
              params={params}
              projectId={projectId}
              returnPosition={returnPosition}
            />
          ) : completion ? (
            <CompletedPipelineRows
              events={events}
              projectId={projectId}
              outcome={completion}
              canReadCI={canReadCI}
            />
          ) : (
            <TimelineEvents
              events={events}
              projectId={projectId}
              params={params}
              returnPosition={returnPosition}
              pageCount={pageCount}
            />
          )
        ) : (
          !query.hasNextPage && (
            <EmptyState
              reason={
                historyMissing || historyUncertain
                  ? 'history'
                  : noSources
                    ? 'source'
                    : 'filters'
              }
              title={emptyTitle}
            />
          )
        )}
        {!stale && failure}
        {!stale && query.hasNextPage && !query.isFetchNextPageError && (
          <Button
            size="xl"
            disabled={query.isFetching}
            onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
          >
            {query.isFetchingNextPage ? 'Загрузка' : 'Ещё'}
          </Button>
        )}
      </section>
    </>
  )
  return stale ? (
    <StaleState snapshotAt={snapshotAt} currentError={failure}>
      {results}
    </StaleState>
  ) : (
    results
  )
}
