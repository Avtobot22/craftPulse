import { Button } from '@gravity-ui/uikit'
import { useInfiniteQuery } from '@tanstack/react-query'
import { generatePath } from 'react-router'
import {
  attemptEntry,
  AttemptWhen,
  CIOutcome,
  groupJobs,
} from '@/entities/check-report'
import { ApiError, pipelineAttemptPages } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  EventJournal,
  DataTable,
  ErrorState,
  InspectionLink,
  LoadingState,
  useInspectionReturn,
  EmptyState,
} from '@/shared/ui'

type CI = NonNullable<
  OpenCodes<components['schemas']['MergeRequestSummary']['ci']>
>

function LiveAttempts({
  api,
  pipelineId,
  scope,
}: {
  api: ApiClient
  pipelineId: string
  scope: URLSearchParams
}) {
  const query = useInfiniteQuery({
    ...pipelineAttemptPages(api, pipelineId),
    refetchOnMount: 'always',
  })
  const waiting =
    query.isPending ||
    (query.isFetching && !query.isFetchedAfterMount && !query.isError)
  useInspectionReturn(!waiting && query.data !== undefined, 'summary-attempt-')
  if (
    query.error instanceof ApiError &&
    ['forbidden', 'not-found', 'auth-required'].includes(query.error.kind)
  )
    return <EmptyState title="Попытки CI недоступны." />
  if (waiting) return <LoadingState />

  const jobs = groupJobs(
    query.data?.pages.flatMap(({ data }) => data) ?? [],
    pipelineId,
  )
  return (
    <>
      {jobs.length > 0 && (
        <EventJournal
          id={'mr-attempts-' + pipelineId}
          label="Исходы попыток CI"
          disclosure="Таблица попыток"
          entries={jobs.flatMap((j) => j.attempts.map(attemptEntry))}
        >
          <DataTable label="Попытки CI" className="cp-summary-attempts" bounded>
            <thead>
              <tr>
                <th scope="col">Задание</th>
                <th scope="col">Попытка</th>
                <th scope="col">Исход</th>
                <th scope="col">Раннер</th>
                <th scope="col">Время</th>
              </tr>
            </thead>
            {jobs.map((job) => {
              const firstFailure = job.attempts.find(
                ({ outcome }) => outcome === 'failed',
              )
              const recovered =
                firstFailure &&
                job.attempts.some(
                  ({ outcome, attempt_no }) =>
                    outcome === 'success' &&
                    attempt_no > firstFailure.attempt_no,
                )
              return (
                <tbody key={job.key}>
                  {job.attempts.map((attempt, index) => {
                    const search = new URLSearchParams(scope)
                    search.set('config_fingerprint', attempt.config_fingerprint)
                    search.set('job_pipeline_id', job.pipelineId)
                    search.set('attempt_id', attempt.id)
                    const link = {
                      pathname: generatePath(routePaths.pipelineJob, {
                        pipelineId,
                        jobKey: attempt.job_key,
                      }),
                      search: search.toString(),
                    }
                    return (
                      <tr key={attempt.id}>
                        {index === 0 && (
                          <th rowSpan={job.attempts.length} scope="rowgroup">
                            {attempt.job_key}
                            {job.pipelineId !== pipelineId && (
                              <small>Дочерняя сборка</small>
                            )}
                            {recovered && (
                              <small>Сбой → успех после повтора</small>
                            )}
                          </th>
                        )}
                        <th scope="row">
                          <InspectionLink
                            id={`summary-attempt-${attempt.id}`}
                            to={link}
                          >
                            Попытка № {attempt.attempt_no}
                          </InspectionLink>
                        </th>
                        <td>
                          <CIOutcome outcome={attempt.outcome} />
                        </td>
                        <td>{attempt.runner_class ?? 'Неизвестен'}</td>
                        <td>
                          <AttemptWhen
                            started={attempt.started_at}
                            finished={attempt.finished_at}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
          </DataTable>
        </EventJournal>
      )}
      {query.isSuccess && jobs.length === 0 && (
        <EmptyState title="Нет доступных попыток." />
      )}
      {query.isError && (
        <ErrorState
          reason="Не удалось загрузить попытки CI"
          retrying={query.isFetching}
          onRetry={() => {
            if (query.isFetchNextPageError) void query.fetchNextPage()
            else void query.refetch()
          }}
        />
      )}
      {query.hasNextPage && !query.isFetchNextPageError && (
        <Button
          size="xl"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          Загрузить ещё попытки
        </Button>
      )}
    </>
  )
}

export function SummaryAttempts({
  api,
  ci,
  canReadCI,
  showLiveAttempts,
  scope,
}: {
  api: ApiClient
  ci: CI | null
  canReadCI: boolean
  showLiveAttempts: boolean
  scope: URLSearchParams
}) {
  return (
    <section className="cp-summary-ci">
      <h3>Попытки CI</h3>
      {ci ? (
        <>
          <div className="cp-summary-line">
            <CIOutcome outcome={ci.outcome} />
            <span>
              Попыток {ci.attempts}, заданий с повтором {ci.retried_jobs}
            </span>
            {canReadCI && (
              <InspectionLink
                id="summary-pipeline"
                to={{
                  pathname: generatePath(routePaths.pipeline, {
                    pipelineId: ci.pipeline_id,
                  }),
                  search: scope.toString(),
                }}
              >
                Открыть сборку
              </InspectionLink>
            )}
          </div>
          {canReadCI && showLiveAttempts && ci.attempts > 0 && (
            <LiveAttempts api={api} pipelineId={ci.pipeline_id} scope={scope} />
          )}
        </>
      ) : (
        <EmptyState title="Нет данных о запуске CI." />
      )}
    </section>
  )
}
