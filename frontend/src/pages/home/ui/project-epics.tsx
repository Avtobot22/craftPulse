import { ChevronDown, ChevronRight } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Fragment, useEffect, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { EpicTaskTree } from '@/entities/epic'
import { RestrictedResults } from '@/entities/result-access'
import {
  ApiError,
  getTask,
  isUnavailableError,
  projectEpics,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import { DataTable, EmptyState, TaskDetailLink } from '@/shared/ui'
import './project-epics.css'

function EpicComposition({
  api,
  id,
  scope,
}: {
  api: ApiClient
  id: string
  scope: TaskDetailSearch
}) {
  const query = useQuery({ ...getTask(api, id), refetchOnMount: 'always' })
  if (query.isError) {
    return isUnavailableError(query.error) ? (
      <p role="status">Состав эпика недоступен.</p>
    ) : (
      <p role="status">
        Не удалось загрузить состав.{' '}
        <Button
          size="m"
          view="outlined"
          onClick={() => {
            void query.refetch()
          }}
        >
          Повторить
        </Button>
      </p>
    )
  }
  if (!query.isFetchedAfterMount || !query.data)
    return <p role="status">Загружаем состав эпика…</p>
  const epic = query.data.epic
  if (!epic?.members.length) {
    return (
      <p>
        {epic?.access_limited
          ? 'Состав эпика недоступен.'
          : 'В доступном составе эпика пока нет задач.'}
      </p>
    )
  }

  const direct = epic.members.filter(({ relation }) => relation === 'child')
  const done = direct.filter(({ status }) => status.meaning === 'done').length
  return (
    <>
      {direct.length > 0 && (
        <p className="cp-project-epics__progress">
          <meter
            min={0}
            max={direct.length}
            value={done}
            aria-label="Готовность доступных прямых задач"
          />
          <span>
            <strong>
              {done} из {direct.length}
            </strong>{' '}
            доступных прямых задач завершены
          </span>
        </p>
      )}
      <EpicTaskTree
        members={epic.members}
        scope={scope}
        prefix={`overview-epic-${id}`}
      />
      <RestrictedResults access_limited={epic.access_limited} />
    </>
  )
}

export function ProjectEpics({
  api,
  project,
  team,
}: {
  api: ApiClient
  project: string
  team?: string | undefined
}) {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const opened = params.get('open_epic')
  const scope = { project_id: project, ...(team && { team_id: team }) }
  const query = useInfiniteQuery({
    ...projectEpics(api, project),
    refetchOnMount: 'always',
  })
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = query
  const sentinel = useRef<HTMLDivElement>(null)
  const keepPage =
    isFetchNextPageError &&
    query.error instanceof ApiError &&
    (query.error.kind === 'network' || (query.error.status ?? 0) >= 500)
  const pages =
    (!query.isError || keepPage) && query.isFetchedAfterMount
      ? (query.data?.pages ?? [])
      : []
  const rows = pages.flatMap((page) => page.data)
  const showTable = rows.length > 0 || (hasNextPage && pages.length > 0)

  useEffect(() => {
    const target = sentinel.current
    const root = target?.closest('.cp-project-epics__scroll')
    if (!target || !root || !hasNextPage || isFetching || isFetchNextPageError)
      return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          observer.disconnect()
          void fetchNextPage({ cancelRefetch: false })
        }
      },
      { root, rootMargin: '0px 0px 120px 0px' },
    )
    observer.observe(target)
    return () => {
      observer.disconnect()
    }
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, showTable])

  function toggleEpic(id: string) {
    const next = new URLSearchParams(params)
    if (opened === id) next.delete('open_epic')
    else next.set('open_epic', id)
    setParams(next, { replace: true, preventScrollReset: true, state })
  }

  return (
    <section
      className="cp-ops__panel cp-ops__wide cp-project-epics"
      id="project-epics"
      aria-labelledby="project-epics-heading"
    >
      <h2 id="project-epics-heading">Эпики проекта</h2>
      {showTable ? (
        <DataTable
          label="Эпики проекта"
          bounded
          className="cp-project-epics__scroll"
        >
          <thead>
            <tr>
              <th scope="col">Эпик</th>
              <th scope="col">Статус в трекере</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const label =
                [row.key, row.title].filter(Boolean).join(' · ') || 'Эпик'
              const expanded = opened === row.id
              const contentId = `overview-epic-content-${row.id}`
              return (
                <Fragment key={row.id}>
                  <tr data-expanded={expanded || undefined}>
                    <th scope="row">
                      <div className="cp-project-epics__entry">
                        <Button
                          view="flat"
                          size="m"
                          type="button"
                          aria-label={
                            (expanded
                              ? 'Свернуть состав: '
                              : 'Раскрыть состав: ') + label
                          }
                          aria-expanded={expanded}
                          {...(expanded && { 'aria-controls': contentId })}
                          onClick={() => {
                            toggleEpic(row.id)
                          }}
                        >
                          <Icon
                            data={expanded ? ChevronDown : ChevronRight}
                            size={16}
                            aria-hidden="true"
                          />
                        </Button>
                        <TaskDetailLink
                          taskId={row.id}
                          params={scope}
                          focusId={`overview-epic-${row.id}`}
                          preserveHistoryState
                          preserveTableScroll
                          restoreFocusOnReturn
                        >
                          {label}
                        </TaskDetailLink>
                      </div>
                    </th>
                    <td>{row.status.name}</td>
                  </tr>
                  {expanded && (
                    <tr className="cp-project-epics__composition">
                      <td colSpan={2} id={contentId}>
                        <EpicComposition
                          key={row.id}
                          api={api}
                          id={row.id}
                          scope={scope}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {hasNextPage && !isFetchNextPageError && (
              <tr className="cp-project-epics__sentinel">
                <td colSpan={2}>
                  <div ref={sentinel}>
                    {query.isFetchingNextPage && (
                      <small role="status">Загружаем следующие эпики…</small>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </DataTable>
      ) : !query.isError ? (
        pages.length ? (
          <EmptyState title="Среди доступных задач проекта эпики пока не найдены." />
        ) : (
          <p role="status">Загружаем эпики…</p>
        )
      ) : null}
      {query.isError && (
        <p role="status">
          Не удалось загрузить{' '}
          {isFetchNextPageError ? 'следующую страницу' : 'эпики'}.{' '}
          <Button
            view="outlined"
            size="m"
            type="button"
            onClick={() => {
              void (isFetchNextPageError
                ? fetchNextPage({ cancelRefetch: false })
                : query.refetch())
            }}
          >
            Повторить
          </Button>
        </p>
      )}
      {pages.some((page) => page.access_limited) && (
        <RestrictedResults access_limited />
      )}
    </section>
  )
}
