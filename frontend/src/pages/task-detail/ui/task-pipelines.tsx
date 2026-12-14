import { useQueries } from '@tanstack/react-query'
import { generatePath, useOutletContext, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { CheckReportState } from '@/entities/check-report'
import { getPipeline } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  contractLabel,
  contractLabels,
  routePaths,
  technicalLabels,
  technicalScope,
} from '@/shared/config'
import {
  FactList,
  ErrorState,
  InspectionLink,
  LoadingState,
  useInspectionReturn,
  EmptyState,
} from '@/shared/ui'
import type { TaskLink } from '../model/task-links'
import { TaskPipelineAttempts } from './task-pipeline-attempts'

type Pipeline = OpenCodes<components['schemas']['Pipeline']>
const attemptHistory = {
  complete: 'Полная',
  truncated: 'Неполная',
  unknown: 'Полнота неизвестна',
} satisfies Record<components['schemas']['Pipeline']['attempt_history'], string>

function PipelineDetails({
  api,
  pipeline,
  reference,
  matchedRequests,
}: {
  api: ApiClient
  pipeline: Pipeline
  reference: TaskLink['to']
  matchedRequests: string[]
}) {
  const [params] = useSearchParams()
  const user = useOutletContext<CurrentUser | undefined>()
  const context = technicalScope(params)
  const summaryContext = new URLSearchParams(context)
  summaryContext.set('head_sha', pipeline.sha)
  const target = {
    pathname: generatePath(routePaths.pipeline, { pipelineId: pipeline.id }),
    search: context.toString(),
  }
  const hasTests = pipeline.reports.some(
    ({ analysis_kind, state }) =>
      analysis_kind === 'junit' &&
      (state === 'received' || state === 'partial'),
  )
  return (
    <>
      <h3>
        <SourceLink url={pipeline.source_url ?? reference.source_url}>
          {reference.display_key
            ? `Pipeline ${reference.display_key}`
            : `Pipeline (${pipeline.ref_name})`}
        </SourceLink>
      </h3>
      <ol
        className="cp-task-proof"
        aria-label="Подтверждённая цепочка до результатов"
      >
        <li>
          <a href="#task-merge-requests">Задача</a>
        </li>
        <li>
          {user?.actions.includes('mr.read') && matchedRequests.length ? (
            <InspectionLink
              id={`task-proof-mr-${pipeline.id}`}
              to={{
                pathname: generatePath(routePaths.mergeRequestSummary, {
                  mr: matchedRequests[0] ?? '',
                }),
                search: summaryContext.toString(),
              }}
            >
              Связанный MR
            </InspectionLink>
          ) : (
            'Связанный MR'
          )}
        </li>
        <li>
          head <code>{pipeline.sha.slice(0, 12)}</code>
        </li>
        <li>
          {user?.actions.includes('ci.read') ? (
            <InspectionLink id={`task-ci-${pipeline.id}`} to={target}>
              Результаты pipeline
            </InspectionLink>
          ) : (
            'CI'
          )}{' '}
          · {contractLabel(contractLabels.ciOutcome, pipeline.outcome)}
        </li>
        <li>
          {user?.actions.includes('ci.read') && pipeline.reports.length ? (
            <InspectionLink
              id={`task-proof-results-${pipeline.id}`}
              to={{
                ...target,
                hash: hasTests ? '#test-executions' : '#pipeline-reports',
              }}
            >
              {hasTests ? 'Выполнения тестов' : 'Статусы отчётов'}
            </InspectionLink>
          ) : (
            'Отчёты недоступны'
          )}
        </li>
      </ol>
      <p>
        Сборка проверяла тот же коммит, который сейчас указан в подтверждённом
        MR <code>{pipeline.sha.slice(0, 12)}</code>.
      </p>
      <dl className="cp-task-detail__meta">
        <div>
          <dt>Исход</dt>
          <dd>{contractLabel(contractLabels.ciOutcome, pipeline.outcome)}</dd>
        </div>
        <div>
          <dt>Статус в источнике</dt>
          <dd>{pipeline.native_status || 'Неизвестен'}</dd>
        </div>
        <div>
          <dt>Начало запуска</dt>
          <dd>
            {pipeline.started_at ? (
              <ActivityTime instant={pipeline.started_at} />
            ) : (
              'Неизвестно'
            )}
          </dd>
        </div>
      </dl>

      <details className="cp-task-detail__disclosure">
        <summary>Сводка попыток и отчётов CI</summary>
        <FactList classicClassName="cp-task-detail__meta">
          <div>
            <dt>Известные попытки</dt>
            <dd>{pipeline.attempts_total}</dd>
          </div>
          <div>
            <dt>Задания с повтором</dt>
            <dd>{pipeline.retried_jobs}</dd>
          </div>
          <div>
            <dt>Разрешённые падения</dt>
            <dd>{pipeline.allowed_failures}</dd>
          </div>
          <div>
            <dt>История попыток</dt>
            <dd>{contractLabel(attemptHistory, pipeline.attempt_history)}</dd>
          </div>
        </FactList>
        {pipeline.reports.length > 0 && (
          <ul aria-label="Отчёты CI">
            {pipeline.reports.map((report) => (
              <li key={report.analysis_kind}>
                {contractLabel(
                  technicalLabels.analysisKind,
                  report.analysis_kind,
                )}
                {', '}
                <CheckReportState state={report.state} />
              </li>
            ))}
          </ul>
        )}
        <TaskPipelineAttempts api={api} pipelineId={pipeline.id} />
      </details>
    </>
  )
}

export function TaskPipelines({
  api,
  links,
  heads,
  waitingForHead,
  headUnavailable,
  mergeRequestsReady,
}: {
  api: ApiClient
  links: TaskLink[]
  heads: ReadonlyMap<string, string>
  waitingForHead: boolean
  headUnavailable: boolean
  mergeRequestsReady: boolean
}) {
  const byPipeline = new Map<
    string,
    { reference: TaskLink['to']; requests: Map<string, string> }
  >()
  for (const { to, from_object_id } of links) {
    const head = heads.get(from_object_id)
    if (!head) continue
    const run = byPipeline.get(to.id) ?? {
      reference: to,
      requests: new Map<string, string>(),
    }
    run.requests.set(from_object_id, head)
    byPipeline.set(to.id, run)
  }
  const pipelines = [...byPipeline.entries()]
  const queries = useQueries({
    queries: pipelines.map(([id]) => getPipeline(api, id)),
  })
  useInspectionReturn(
    mergeRequestsReady && queries.every((query) => !query.isPending),
  )
  const items = pipelines.flatMap(([id, { reference, requests }], index) => {
    const query = queries[index]
    if (!query) return []
    if (query.isSuccess) {
      const { data } = query
      const matchedRequests = [...requests]
        .filter(([, sha]) => sha === data.sha)
        .map(([id]) => id)
      return matchedRequests.length > 0
        ? [
            <li key={id}>
              <PipelineDetails
                api={api}
                pipeline={data}
                reference={reference}
                matchedRequests={matchedRequests}
              />
            </li>,
          ]
        : []
    }
    return [
      <li key={id}>
        {query.isError ? (
          <ErrorState
            reason={
              reference.display_key
                ? `Не удалось загрузить pipeline ${reference.display_key}`
                : 'Не удалось загрузить pipeline'
            }
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </li>,
    ]
  })
  return (
    <section aria-labelledby="task-pipelines">
      <h2 id="task-pipelines">CI текущего head</h2>
      {waitingForHead && <LoadingState />}
      {headUnavailable && (
        <p>Часть запусков CI нельзя проверить, пока head MR недоступен.</p>
      )}
      {items.length > 0 ? (
        <ul className="cp-task-detail__cards">{items}</ul>
      ) : (
        !waitingForHead &&
        !headUnavailable && (
          <EmptyState title="Нет доступных запусков CI для подтверждённых MR на текущем head." />
        )
      )}
    </section>
  )
}
