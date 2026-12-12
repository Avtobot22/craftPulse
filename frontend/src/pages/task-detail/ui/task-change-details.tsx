import { useQueries, useQuery } from '@tanstack/react-query'
import { generatePath, useOutletContext, useSearchParams } from 'react-router'
import { ActivityTime, ActorKindBadge, SourceLink } from '@/entities/activity'
import { ReviewWaitDetails, ReviewImpact } from '@/entities/merge-request'
import { getMergeRequest, getMergeRequestSummary } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  contractLabel,
  routePaths,
  taskAnalysisLinks,
  technicalScope,
} from '@/shared/config'
import { ErrorState, InspectionLink, LoadingState } from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import type { TaskDetail } from '../model/task-evidence'
import { taskLinks } from '../model/task-links'
import type { TaskLink } from '../model/task-links'
import { TaskLinks } from './task-links'
import { TaskPipelines } from './task-pipelines'
import { TaskProductionEvidence } from './task-production-evidence'

type MergeRequest = OpenCodes<components['schemas']['MergeRequest']>

const mrStates = {
  open: 'Открыт',
  merged: 'Слит',
  closed: 'Закрыт',
} satisfies Record<components['schemas']['MergeRequest']['state'], string>

function LinkedImpact({ api, mr }: { api: ApiClient; mr: MergeRequest }) {
  const options = getMergeRequestSummary(api, mr.id, { head_sha: mr.head_sha })
  const query = useQuery({
    ...options,
    queryKey: [...options.queryKey, mr.head_sha],
    refetchOnMount: 'always',
  })
  if (query.isPending) return <p>Загружаем результат проверок…</p>
  if (
    !query.data ||
    query.isError ||
    query.data.head_sha !== mr.head_sha ||
    query.data.status !== 'ready'
  )
    return <p>Нет доступной сводки проверок для текущего коммита.</p>
  return <ReviewImpact summary={query.data} compact />
}

function MergeRequestDetails({
  api,
  mr,
  reference,
  task,
}: {
  api: ApiClient
  mr: MergeRequest
  reference: TaskLink['to']
  task: TaskDetail
}) {
  const [search] = useSearchParams()
  const user = useOutletContext<CurrentUser | undefined>()
  const canReadMR = user?.actions.includes('mr.read')
  const summarySearch = technicalScope(search)
  summarySearch.set('head_sha', mr.head_sha)
  const from = search.get('from')
  const to = search.get('to')
  const label = [mr.iid === null ? null : `!${String(mr.iid)}`, mr.title]
    .filter(Boolean)
    .join(' ')
  return (
    <>
      <h3>
        <SourceLink url={mr.source_url ?? reference.source_url}>
          {label || basisLabel(reference) || 'Запрос на слияние'}
        </SourceLink>
      </h3>
      <dl className="cp-task-detail__meta">
        <div>
          <dt>Состояние</dt>
          <dd>
            {contractLabel(mrStates, mr.state)}
            {mr.draft && ' (черновик)'}
          </dd>
        </div>
        <div>
          <dt>Готовность к ревью</dt>
          <dd>
            {mr.ready_at ? (
              <ActivityTime instant={mr.ready_at} />
            ) : (
              'Дата готовности неизвестна'
            )}
          </dd>
        </div>
        <div>
          <dt>Автор</dt>
          <dd>
            {mr.author.display_name ?? 'Неизвестный автор'},{' '}
            <ActorKindBadge kind={mr.author.kind} />
          </dd>
        </div>
        <div>
          <dt>Ожидание ревью</dt>
          <dd>
            <ReviewWaitDetails wait={mr.review_wait} />
          </dd>
        </div>
      </dl>
      <details className="cp-task-detail__disclosure">
        <summary>Ревизия изменения</summary>
        <p>
          Текущий head SHA <code>{mr.head_sha}</code>
        </p>
      </details>
      {canReadMR && <LinkedImpact api={api} mr={mr} />}
      {canReadMR && (
        <p>
          <InspectionLink
            id={`task-mr-${mr.id}`}
            to={{
              pathname: generatePath(routePaths.mergeRequestSummary, {
                mr: encodeURIComponent(mr.id),
              }),
              search: summarySearch.toString(),
            }}
          >
            Сводка MR
          </InspectionLink>
        </p>
      )}
      {canReadMR && task.project_id && (
        <p>
          <InspectionLink
            id={`task-review-queue-${mr.id}`}
            to={taskAnalysisLinks.mergeRequestQueue({
              project_id: task.project_id,
              ...(task.team_id ? { team_id: task.team_id } : {}),
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
            })}
          >
            Очередь ревью проекта
          </InspectionLink>
        </p>
      )}
    </>
  )
}

export function TaskChangeDetails({
  api,
  task,
  canDecide,
  refreshTask,
}: {
  api: ApiClient
  task: TaskDetail
  canDecide: boolean
  refreshTask: () => Promise<void>
}) {
  const { confirmed, candidates, runs } = taskLinks(task)
  const requests = useQueries({
    queries: confirmed.map(({ to }) => getMergeRequest(api, to.id)),
  })
  const heads = new Map<string, string>()
  const linkedRunMRs = new Set(runs.map(({ from_object_id }) => from_object_id))
  let waitingForHead = false
  let headUnavailable = false
  let hasMerged = false
  let hasConfirmedOpen = false
  for (const [index, { to }] of confirmed.entries()) {
    const request = requests[index]
    if (
      request?.isSuccess &&
      !(request.isFetching && !request.isFetchedAfterMount)
    ) {
      heads.set(to.id, request.data.head_sha)
      if (request.data.state === 'merged') hasMerged = true
      if (request.data.state === 'open') hasConfirmedOpen = true
    } else if (linkedRunMRs.has(to.id)) {
      if (request?.isError) headUnavailable = true
      else waitingForHead = true
    }
  }

  return (
    <>
      <TaskLinks
        api={api}
        task={task}
        confirmed={confirmed}
        candidates={candidates}
        hasMerged={hasMerged}
        canDecide={canDecide}
        refreshTask={refreshTask}
      />
      {confirmed.length > 0 && (
        <section aria-labelledby="task-merge-requests">
          <h2 id="task-merge-requests">Подтверждённые MR</h2>
          {task.status.meaning === 'done' && hasConfirmedOpen && (
            <p role="status">
              Задача завершена по процессу, связанный MR ещё открыт. Проверьте
              состояние изменения в карточке MR.
            </p>
          )}
          {task.production_delivery && (
            <TaskProductionEvidence evidence={task.production_delivery} />
          )}
          <ul className="cp-task-detail__cards">
            {confirmed.map(({ to }, index) => {
              const request = requests[index]
              return (
                <li key={to.id}>
                  {request?.isSuccess ? (
                    <MergeRequestDetails
                      api={api}
                      mr={request.data}
                      reference={to}
                      task={task}
                    />
                  ) : (
                    <>
                      <h3>{basisLabel(to) || 'Запрос на слияние'}</h3>
                      {request?.isError ? (
                        <ErrorState
                          reason="Не удалось загрузить данные MR"
                          onRetry={() => void request.refetch()}
                          retrying={request.isFetching}
                        />
                      ) : (
                        <LoadingState />
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <TaskPipelines
        api={api}
        links={runs}
        heads={heads}
        waitingForHead={waitingForHead}
        headUnavailable={headUnavailable}
        mergeRequestsReady={requests.every((request) => !request.isPending)}
      />
    </>
  )
}
