import { ListCheck } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import { ApiError, listTasks } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import type { ApiClient } from '@/shared/api'
import {
  PageHeading,
  CursorPagination,
  ErrorState,
  LoadingState,
  StaleState,
  UnavailableRedirect,
} from '@/shared/ui'
import {
  readPreviousCursors,
  readTaskListSearch,
  taskAgingFilterLabel,
} from '../model/task-list-search'
import { TaskFilters } from './task-filters'
import { TaskListResults } from './task-list-results'
import './task-list-page.css'

export function TaskListPage({ api }: { api: ApiClient }) {
  const [search, setSearch] = useSearchParams()
  const { actions } = useOutletContext<CurrentUser>()
  const navigate = useNavigate()
  const retryFocus = useRef(false)
  const location = useLocation()
  const heading = useRef<HTMLHeadingElement>(null)
  const params = readTaskListSearch(search)
  const {
    cursor = '',
    limit,
    sort,
    status_meaning: status = '',
    over_target: overTarget,
    team_id,
    project_id,
  } = params
  const previous = cursor ? readPreviousCursors(location.state) : []
  const deadline = overTarget === undefined ? '' : String(overTarget)
  const aging = taskAgingFilterLabel(params)
  const scope = {
    ...(team_id ? { team_id } : {}),
    ...(project_id ? { project_id } : {}),
  }

  const query = useQuery({
    ...listTasks(api, params),
    refetchOnMount: 'always',
  })
  useEffect(() => {
    if (!retryFocus.current || query.isFetching) return
    retryFocus.current = false
    if (query.isSuccess && document.activeElement === document.body)
      heading.current?.focus()
  }, [query.isFetching, query.isSuccess])
  const error = query.error instanceof ApiError ? query.error : null
  const correlationId = error?.problem?.correlation_id
  if (error?.kind === 'forbidden' || error?.kind === 'not-found') {
    return <UnavailableRedirect error={error} />
  }
  const waiting =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  const stale =
    query.isError &&
    (error?.kind === 'network' || (error?.problem?.status ?? 0) >= 500)
  const page = waiting || (query.isError && !stale) ? undefined : query.data
  const failure = query.isError && (
    <ErrorState
      reason="Не удалось загрузить список задач"
      {...(correlationId ? { correlationId } : {})}
      retrying={query.isFetching}
      onRetry={() => {
        retryFocus.current = true
        void query.refetch()
      }}
    />
  )

  function update(
    values: Record<string, string>,
    taskListCursors: string[] = [],
  ) {
    const next = new URLSearchParams(search)
    for (const [name, value] of Object.entries(values)) {
      if (value === '') next.delete(name)
      else next.set(name, value)
    }
    heading.current?.focus()
    setSearch(next, { state: { taskListCursors } })
  }

  function apply(status: string, target: string) {
    update({ status_meaning: status, over_target: target, cursor: '' })
  }

  function clearAging() {
    update({ aging_stage: '', age_band: '', aging_snapshot: '', cursor: '' })
  }

  const results = page && (
    <TaskListResults
      page={page}
      scope={scope}
      {...(actions.includes('org.manage')
        ? { openOrganization: () => void navigate(routePaths.organization) }
        : {})}
      sort={sort}
      onSort={(nextSort) => {
        update({ sort: nextSort, cursor: '' })
      }}
      {...(status || deadline
        ? {
            resetFilters: () => {
              apply('', '')
            },
          }
        : {})}
    />
  )

  return (
    <section className="cp-task-list" aria-labelledby="task-list-heading">
      <PageHeading
        title="Задачи"
        icon={ListCheck}
        id="task-list-heading"
        headingRef={heading}
      >
        Отберите задачи по статусу и целевому сроку. Откройте задачу, чтобы
        посмотреть её историю.
      </PageHeading>
      {(params.task_type ?? params.untyped) && (
        <div className="cp-filter-panel">
          <strong>Тип задач: {params.task_type ?? 'Без типа'}</strong>
          <button
            type="button"
            onClick={() => {
              update({ task_type: '', untyped: '', cursor: '' })
            }}
          >
            Показать все типы
          </button>
        </div>
      )}
      {aging && (
        <div className="cp-filter-panel">
          <strong>Возраст работы: {aging}</strong>
          <button type="button" onClick={clearAging}>
            Снять фильтр возраста
          </button>
        </div>
      )}
      <TaskFilters
        key={JSON.stringify([team_id, project_id, status, deadline])}
        status={status}
        overTarget={deadline}
        onApply={apply}
      />
      <CursorPagination
        label="Страницы задач"
        compact
        cursor={cursor}
        next={stale ? null : (page?.next_cursor ?? null)}
        previous={previous}
        limit={limit}
        received={
          page && !page.access_limited && page.access_notes.length === 0
            ? page.data.length
            : undefined
        }
        goTo={(cursor, cursors, limit) => {
          update({ cursor, limit }, cursors)
        }}
      />
      {waiting ? (
        <LoadingState />
      ) : page && stale ? (
        <StaleState
          snapshotAt={new Date(query.dataUpdatedAt).toISOString()}
          currentError={failure}
        >
          {results}
        </StaleState>
      ) : (
        (results ?? failure)
      )}
    </section>
  )
}
