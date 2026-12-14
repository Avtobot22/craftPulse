import { Button } from '@gravity-ui/uikit'
import { ListCheck } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
  useLocation,
  NavigationType,
  useNavigationType,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import { FilterPresets } from '@/features/filter-presets'
import { ApiError, listTasks } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { readTaskReturnFocus } from '@/shared/config'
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
  taskPresetFilters,
  validateTaskPreset,
} from '../model/task-list-search'
import { TaskFilters } from './task-filters'
import { TaskListResults } from './task-list-results'
import './task-list-page.css'

export function TaskListPage({ api }: { api: ApiClient }) {
  const [search, setSearch] = useSearchParams()
  const [presetApplied, setPresetApplied] = useState(0)
  const current = useOutletContext<CurrentUser>()
  const location = useLocation()
  const returning =
    useNavigationType() === NavigationType.Pop &&
    Boolean(readTaskReturnFocus(location.state))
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
  const error = query.error instanceof ApiError ? query.error : null
  const correlationId = error?.problem?.correlation_id
  if (error?.kind === 'forbidden' || error?.kind === 'not-found') {
    return <UnavailableRedirect error={error} />
  }
  const waiting =
    query.isPending ||
    (query.isFetching &&
      !query.isFetchedAfterMount &&
      !(returning && query.data))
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
        void query.refetch()
      }}
    />
  )

  function update(
    values: Record<string, string>,
    taskListCursors: string[] = [],
    keepScroll = false,
  ) {
    const next = new URLSearchParams(search)
    for (const [name, value] of Object.entries(values)) {
      if (value === '') next.delete(name)
      else next.set(name, value)
    }
    setSearch(next, {
      state: { taskListCursors },
      preventScrollReset: keepScroll,
    })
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
      canOpenOrganization={current.actions.includes('org.manage')}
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
        actions={
          <FilterPresets
            current={current}
            page="tasks"
            teamId={team_id ?? ''}
            projectId={project_id ?? ''}
            search={search}
            capture={
              params.task_type || params.untyped || aging
                ? 'Снимите отбор по типу и возрасту, чтобы сохранить набор.'
                : taskPresetFilters(params)
            }
            validate={validateTaskPreset}
            onApply={(values) => {
              setPresetApplied((count) => count + 1)
              update(
                {
                  status_meaning: values.get('status_meaning') ?? '',
                  over_target: values.get('over_target') ?? '',
                  sort: values.get('sort') ?? '',
                  task_type: '',
                  untyped: '',
                  aging_stage: '',
                  age_band: '',
                  aging_snapshot: '',
                  cursor: '',
                },
                [],
                true,
              )
            }}
          />
        }
        title="Задачи"
        icon={ListCheck}
        description="Задачи команды, их статусы и целевые сроки."
        id="task-list-heading"
      />
      <TaskFilters
        key={JSON.stringify([
          team_id,
          project_id,
          status,
          deadline,
          presetApplied,
        ])}
        status={status}
        overTarget={deadline}
        onApply={apply}
        context={
          <>
            {(params.task_type ?? params.untyped) && (
              <div className="cp-filter-form__context">
                <strong>Тип задач: {params.task_type ?? 'Без типа'}</strong>
                <Button
                  view="flat"
                  size="m"
                  type="button"
                  onClick={() => {
                    update({ task_type: '', untyped: '', cursor: '' })
                  }}
                >
                  Показать все типы
                </Button>
              </div>
            )}
            {aging && (
              <div className="cp-filter-form__context">
                <strong>Возраст работы: {aging}</strong>
                <Button view="flat" size="m" type="button" onClick={clearAging}>
                  Снять фильтр возраста
                </Button>
              </div>
            )}
          </>
        }
      />
      {waiting ? (
        <LoadingState
          minHeight={360}
          blocks={[{ width: '100%', height: 360 }]}
        />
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
      <CursorPagination
        label="Страницы задач"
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
    </section>
  )
}
