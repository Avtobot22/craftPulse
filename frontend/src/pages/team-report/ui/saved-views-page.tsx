import { Bookmark } from '@gravity-ui/icons'
import { Button, Label } from '@gravity-ui/uikit'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useLocation, useOutletContext } from 'react-router'
import { isUnavailableError, type ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import {
  CursorPagination,
  DataTable,
  DialogFrame,
  ErrorState,
  LoadingState,
  PageHeading,
  SectionNavigation,
  UnavailableRedirect,
  useCursorSearch,
  EmptyState,
} from '@/shared/ui'
import { listSavedViews, savedViewKey, savedViewsKey } from '../api/saved-views'
import type { SavedView } from '../api/saved-views'
import { formatTime } from '../model/metrics'
import { savedViewPath } from '../model/saved-view-links'
import { CopySavedView } from './copy-saved-view'
import './team-report.css'

const pagingKeys = { cursor: 'views_cursor', limit: 'views_limit' }

export function SavedViewsPage({ api }: { api: ApiClient }) {
  const { page } = useCursorSearch(pagingKeys)
  const { cursor, limit, previous, goTo } = page
  const location = useLocation()
  const listSearch = location.search
  const state: unknown = location.state
  const { areas } = useOutletContext<CurrentUser>()
  const [announcement, setAnnouncement] = useState('')
  const [selection, setSelection] = useState<SavedView>()
  const list = useQuery({
    queryKey: [...savedViewsKey, cursor, limit],
    queryFn: ({ signal }) => listSavedViews(api, cursor, limit, signal),
    refetchOnMount: 'always',
  })
  const rows = list.isSuccess && list.isFetchedAfterMount ? list.data.data : []
  const reportSearch =
    state &&
    typeof state === 'object' &&
    'reportSearch' in state &&
    typeof state.reportSearch === 'string'
      ? state.reportSearch
      : undefined

  if (isUnavailableError(list.error))
    return <UnavailableRedirect error={list.error} />

  return (
    <section className="cp-team-report">
      <PageHeading
        title="Сохранённые срезы"
        icon={Bookmark}
        description="Фильтры и периоды отчётов, которые можно открыть повторно."
        footer={
          <SectionNavigation
            label="Возврат"
            back={
              reportSearch !== undefined && {
                pathname: routePaths.teamReport,
                search: reportSearch,
              }
            }
          />
        }
      />
      {announcement && <p role="status">{announcement}</p>}
      {list.isError ? (
        <ErrorState
          reason="Не удалось прочитать список срезов"
          onRetry={() => void list.refetch()}
        />
      ) : !list.isFetchedAfterMount ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState
          title={
            cursor
              ? 'На этой странице нет сохранённых срезов.'
              : 'Сохраните срез из отчёта команды, чтобы он появился в списке.'
          }
        />
      ) : (
        <DataTable
          className="cp-team-report__saved-table"
          label="Сохранённые срезы"
        >
          <thead>
            <tr>
              <th scope="col">Название</th>
              <th scope="col">Область</th>
              <th scope="col">Период (UTC)</th>
              <th scope="col">Действия</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((view) => (
              <tr key={view.id}>
                <td>
                  <Link
                    to={savedViewPath(view.id)}
                    state={{
                      savedViewsSearch: listSearch,
                      reportSearch,
                      pageCursors: previous,
                    }}
                  >
                    {view.name}
                  </Link>
                  <div className="cp-team-report__saved-revision">
                    <Label size="s">
                      {view.pinned_revision_id
                        ? 'Закреплённая ревизия'
                        : 'Актуальная ревизия'}
                    </Label>
                  </div>
                </td>
                <td>{savedArea(view.filters, areas)}</td>
                <td>
                  <SavedPeriod filters={view.filters} />
                </td>
                <td>
                  <div className="cp-team-report__actions">
                    <CopySavedView id={view.id} name={view.name} />
                    <Button
                      size="xl"
                      view="flat"
                      aria-label={`Удалить срез «${view.name}»`}
                      onClick={() => {
                        setAnnouncement('')
                        setSelection(view)
                      }}
                    >
                      Удалить
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {(rows.length > 0 || cursor) && (
        <CursorPagination
          label="Страницы сохранённых срезов"
          cursor={cursor}
          limit={limit}
          previous={previous}
          next={
            list.isSuccess && list.isFetchedAfterMount
              ? list.data.next_cursor
              : null
          }
          loading={list.isFetching}
          received={
            list.isSuccess && list.isFetchedAfterMount ? rows.length : undefined
          }
          goTo={goTo}
        />
      )}
      {selection && (
        <DeleteViewDialog
          api={api}
          selection={selection}
          onClose={() => {
            setSelection(undefined)
          }}
          onDeleted={() => {
            if (cursor && rows.length === 1)
              goTo(previous.at(-1) ?? '', previous.slice(0, -1), String(limit))
            setAnnouncement('Срез удалён')
          }}
        />
      )}
    </section>
  )
}

function savedArea(filters: SavedView['filters'], areas: CurrentUser['areas']) {
  const team = areas.teams.find(({ id }) => id === filters.scope_team_id)?.name
  const projects = filters.project_id?.map(
    (id) =>
      areas.projects.find((project) => project.id === id)?.name ??
      'Недоступный проект',
  )
  if (projects?.length)
    return [...(team ? [team] : []), ...new Set(projects)].join(' / ')
  if (team) return team
  return filters.scope_team_id ? 'Недоступная команда' : 'Команда отчёта'
}

function SavedPeriod({ filters }: { filters: SavedView['filters'] }) {
  if (!filters.from || !filters.to)
    return `${String(filters.period_days ?? 90)} дн. до даты ревизии`
  return (
    <>
      <time dateTime={filters.from}>{formatTime(filters.from, 'UTC')}</time>
      {' - '}
      <time dateTime={filters.to}>{formatTime(filters.to, 'UTC')}</time>
    </>
  )
}

function DeleteViewDialog({
  api,
  selection,
  onClose,
  onDeleted,
}: {
  api: ApiClient
  selection: SavedView
  onClose: () => void
  onDeleted: () => void
}) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => api.deleteSavedView(selection.id),
    onSuccess: () => {
      queryClient.setQueriesData<Awaited<ReturnType<typeof listSavedViews>>>(
        { queryKey: savedViewsKey },
        (data) =>
          data && {
            ...data,
            data: data.data.filter(({ id }) => id !== selection.id),
          },
      )
      queryClient.removeQueries({ queryKey: savedViewKey(selection.id) })
      void queryClient.invalidateQueries({ queryKey: savedViewsKey })
      onDeleted()
      onClose()
    },
  })
  return (
    <DialogFrame
      title="Удалить сохранённый срез?"
      description={`Срез «${selection.name}» исчезнет из списка, его ссылка перестанет открываться.`}
      onCancel={() => {
        if (!mutation.isPending) onClose()
      }}
      actions={
        <>
          <Button size="xl" disabled={mutation.isPending} onClick={onClose}>
            Отмена
          </Button>
          <Button
            size="xl"
            view="outlined"
            loading={mutation.isPending}
            disabled={mutation.isPending}
            onClick={() => {
              mutation.mutate()
            }}
          >
            Удалить
          </Button>
        </>
      }
    >
      {mutation.isError && (
        <p role="alert">Не удалось удалить срез. Повторите попытку.</p>
      )}
    </DialogFrame>
  )
}
