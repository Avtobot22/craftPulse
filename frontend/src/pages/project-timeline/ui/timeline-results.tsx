import { useVisualMode } from '@/shared/lib/visual-mode'
import { DailyAgenda } from './daily-agenda'
import { providerLabel, pipelineCompletionLabels } from '@/shared/config'
import { Alert, Button, Text } from '@gravity-ui/uikit'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { useLocation } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import {
  ApiError,
  loadMetricRevision,
  projectTimelinePages,
} from '@/shared/api'
import type { ApiClient, ProjectTimelineParams } from '@/shared/api'
import {
  EventJournal,
  JournalRecords,
  EmptyState,
  ErrorState,
  LoadingState,
  StaleState,
  UnavailableRedirect,
} from '@/shared/ui'
import { TimelineLanes } from './timeline-lanes'
import { readTimelineReturn } from '../model/timeline-return'
import { DailyBrief } from './daily-brief'
import { TimelineCoverage, timelineCoverage } from './timeline-coverage'
import { CompletedPipelineRows, TimelineEvents } from './timeline-events'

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
  const agenda = useVisualMode() && params.daily
  const query = useInfiniteQuery({
    ...projectTimelinePages(api, projectId, params),
    refetchOnMount: 'always',
  })
  const location = useLocation()
  const returnPosition = readTimelineReturn(location.state)
  const focusEvents = useCallback(
    (heading: HTMLHeadingElement | null) => {
      if (location.hash === '#timeline-results' && !returnPosition)
        heading?.focus()
    },
    [location.hash, returnPosition],
  )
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
      {!params.daily && !completion && (
        <TimelineLanes
          events={events}
          params={params}
          hasMore={query.hasNextPage}
          partial={
            query.hasNextPage ||
            !!params.cursor ||
            limited ||
            historyMissing ||
            noSources ||
            historyUncertain
          }
        />
      )}
      {(!agenda || historyMissing || historyUncertain) && (
        <TimelineCoverage page={page} from={params.from} to={params.to} />
      )}
      <RestrictedResults access_limited={limited} />
      <section
        className="cp-timeline__results"
        aria-labelledby="timeline-results"
      >
        <Text
          as="h2"
          variant="header-2"
          id="timeline-results"
          ref={focusEvents}
          tabIndex={-1}
        >
          {params.daily
            ? agenda
              ? 'Повестка дня'
              : 'Изменения плана и проверок'
            : completion
              ? 'Завершённые сборки'
              : 'События'}
        </Text>
        {params.daily && !agenda && (
          <p>
            До трёх изменений за день. Сначала сбои проверок и изменения связей,
            сроков и ответственных за ревью.
          </p>
        )}
        {!agenda && events.length > 0 && (
          <Text as="p" role="status" color="secondary">
            Получено: {events.length}
          </Text>
        )}
        {events.length ? (
          agenda ? (
            <DailyAgenda
              api={api}
              events={events}
              projectId={projectId}
              params={params}
              returnPosition={returnPosition}
              canReadCI={canReadCI}
            />
          ) : params.daily ? (
            <DailyBrief
              events={events}
              params={params}
              projectId={projectId}
              returnPosition={returnPosition}
            />
          ) : completion ? (
            <EventJournal
              id="timeline-completed"
              label="Завершения по времени"
              disclosure="Список сборок"
              entries={events.map((e) => ({
                id: e.id,
                title: e.object.display_key ?? e.object.title ?? 'Сборка',
                state: pipelineCompletionLabels[completion],
                at: e.event_time,
                ...(completion === 'failed' ? { tone: 'issue' } : {}),
              }))}
            >
              <CompletedPipelineRows
                events={events}
                projectId={projectId}
                outcome={completion}
                canReadCI={canReadCI}
              />
            </EventJournal>
          ) : (
            <JournalRecords
              id="timeline-rows"
              label={'Все события (' + String(events.length) + ')'}
              initiallyOpen={
                !!returnPosition || location.hash === '#timeline-results'
              }
            >
              <TimelineEvents
                events={events}
                projectId={projectId}
                params={params}
                returnPosition={returnPosition}
                pageCount={pageCount}
              />
            </JournalRecords>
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
      {agenda &&
        !historyMissing &&
        !historyUncertain &&
        ((page.sources?.length ?? 0) > 0 || page.history_from !== null) && (
          <details className="cp-surface cp-agenda-sources">
            <summary>
              История по источникам ·{' '}
              {page.sources?.length
                ? page.sources.map((s) => providerLabel(s.provider)).join(' · ')
                : 'Проект'}
            </summary>
            <TimelineCoverage page={page} from={params.from} to={params.to} />
          </details>
        )}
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
