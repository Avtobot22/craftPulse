import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import {
  Link,
  useLocation,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, getTask, isUnavailableError } from '@/shared/api'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { readTaskOrigin, taskAnalysisLinks } from '@/shared/config'
import {
  ErrorState,
  LoadingState,
  StaleState,
  TaskReturnLink,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { useTaskHistory } from '../model/use-task-history'
import { taskHistoryFocus } from '../model/task-history-link'
import { TaskChangeDetails } from './task-change-details'
import { RequirementTests } from './requirement-tests'
import { TaskContext } from './task-context'
import { TaskEpic } from './task-epic'
import { TaskHeader } from './task-header'
import { TaskHistory } from './task-history'
import { TaskObservations } from './task-observations'
import { TaskReleaseReadiness } from './task-release-readiness'
import { TaskBlocks, TaskTiming } from './task-timing'
import './task-detail-page.css'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu

export function TaskDetailPage({ api }: { api: ApiClient }) {
  const { taskId } = useParams()
  if (!taskId || !uuid.test(taskId)) return <UnavailableRedirect />
  return (
    <TaskDetailContent key={taskId} api={api} taskId={taskId.toLowerCase()} />
  )
}

function TaskDetailContent({
  api,
  taskId,
}: {
  api: ApiClient
  taskId: string
}) {
  const location = useLocation()
  const state: unknown = location.state
  const { hash } = location
  const context = useOutletContext<
    | (Pick<CurrentUser, 'actions' | 'roles'> & { teams: Team[] | undefined })
    | undefined
  >()
  const [params] = useSearchParams()
  const revisionId = params.get('revision_id')
  const revision = revisionId && uuid.test(revisionId) ? revisionId : null
  const focusedEvent = taskHistoryFocus(hash, params.get('history_at'))
  const origin = readTaskOrigin(state)
  const task = useQuery({
    ...getTask(api, taskId),
    refetchOnMount: 'always',
    gcTime: 0,
  })
  const waiting =
    task.isPending || (task.isFetching && !task.isFetchedAfterMount)
  const historyAnchor = hash === '#task-history' || focusedEvent !== undefined
  useInspectionReturn(
    !waiting && Boolean(task.data) && !historyAnchor,
    '',
    true,
  )
  const {
    history,
    pending: historyPending,
    pages,
    events,
  } = useTaskHistory(
    api,
    taskId,
    !waiting && !isUnavailableError(task.error) ? task.data : undefined,
    focusedEvent,
  )

  const denial = [task.error, history.error].find(isUnavailableError)
  if (denial) return <UnavailableRedirect error={denial} />

  const detail = task.data
  const teamId = params.get('team_id')
  const projectId = params.get('project_id')
  const taskScope = {
    ...(teamId ? { team_id: teamId } : {}),
    ...(projectId ? { project_id: projectId } : {}),
  }
  const back = origin ? (
    <TaskReturnLink origin={origin} />
  ) : (
    <Button
      component={Link}
      to={taskAnalysisLinks.taskList(taskScope)}
      replace
      role="link"
      size="m"
      view="outlined"
    >
      Назад
    </Button>
  )
  const correlationId =
    task.error instanceof ApiError
      ? task.error.problem?.correlation_id
      : undefined
  const failure = task.isError && (
    <ErrorState
      reason="Не удалось загрузить карточку задачи"
      {...(correlationId ? { correlationId } : {})}
      onRetry={() => {
        void task.refetch()
      }}
      retrying={task.isFetching}
    />
  )
  const team = context?.teams?.find(({ id }) => id === detail?.team_id)
  const canDecide =
    detail?.project_id != null &&
    context?.actions.includes('links.decide') === true &&
    context.roles.some(
      ({ role, project_id, team_id, service_id }) =>
        role === 'project_manager' &&
        (project_id === detail.project_id ||
          (project_id === null && team_id === null && service_id === null)),
    )
  const content = !waiting && detail && (
    <>
      <TaskContext task={detail} scope={taskScope} />
      <RestrictedResults redactions={detail.redactions} />
      <TaskObservations task={detail} events={events} />
      {detail.epic && (
        <TaskEpic
          epic={detail.epic}
          scope={taskScope}
          canReadMR={context?.actions.includes('mr.read') === true}
        />
      )}
      <TaskChangeDetails
        api={api}
        task={detail}
        canDecide={canDecide && !task.isError}
        refreshTask={async () => {
          await task.refetch({ throwOnError: true })
        }}
      />
      {detail.project_id && context?.actions.includes('ci.read') && (
        <TaskReleaseReadiness
          api={api}
          project={detail.project_id}
          task={detail.id}
          taskKey={detail.key}
        />
      )}
      {detail.key && context?.actions.includes('ci.read') && (
        <RequirementTests
          taskKey={detail.key}
          runs={detail.requirement_runs ?? []}
        />
      )}
      <TaskTiming task={detail} revision={revision} />
      <TaskBlocks
        task={detail}
        revision={revision}
        events={events}
        receivedAt={task.dataUpdatedAt}
      />
      <TaskHistory
        events={events}
        historyFrom={pages[0]?.history_from ?? null}
        accessLimited={pages.some((page) => page.access_limited)}
        accessNotes={pages.flatMap((page) => page.access_notes)}
        pending={historyPending}
        fetching={history.isFetching}
        more={history.hasNextPage}
        error={history.error}
        snapshotAt={history.dataUpdatedAt}
        historyAnchor={historyAnchor}
        {...(focusedEvent ? { focusEventId: focusedEvent.eventId } : {})}
        loadMore={() => {
          void history.fetchNextPage({ cancelRefetch: false })
        }}
        retry={() => {
          if (history.isFetchNextPageError) void history.fetchNextPage()
          else void history.refetch()
        }}
      />
    </>
  )
  return (
    <article className="cp-task-detail">
      <TaskHeader
        navigation={back}
        task={waiting ? undefined : detail}
        teamName={team?.name ?? detail?.team_id ?? undefined}
      />
      {waiting && <LoadingState />}
      {failure &&
        (detail ? (
          <StaleState
            snapshotAt={new Date(task.dataUpdatedAt).toISOString()}
            currentError={failure}
          >
            {null}
          </StaleState>
        ) : (
          failure
        ))}
      {content}
    </article>
  )
}
