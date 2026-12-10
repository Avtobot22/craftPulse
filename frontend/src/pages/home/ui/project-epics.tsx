import { Button } from '@gravity-ui/uikit'
import { useInfiniteQuery } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { RestrictedResults } from '@/entities/result-access'
import { projectEpics } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { DataTable, EmptyState } from '@/shared/ui'
import type { ScopeLink } from '../model/operations'

export function ProjectEpics({
  api,
  project,
  link,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
}) {
  const query = useInfiniteQuery({
    ...projectEpics(api, project),
    refetchOnMount: 'always',
  })
  const pages =
    query.isError || !query.isFetchedAfterMount ? [] : (query.data?.pages ?? [])
  const rows = pages.flatMap((page) => page.data)
  return (
    <section
      className="cp-ops__panel cp-ops__wide"
      id="project-epics"
      aria-labelledby="project-epics-heading"
    >
      <h2 id="project-epics-heading">Эпики проекта</h2>
      {rows.length > 0 ? (
        <>
          <p>
            Откройте эпик, чтобы увидеть его состав, изменение объёма работ и
            задачи за выбранный период.
          </p>
          <DataTable label="Эпики проекта" bounded>
            <thead>
              <tr>
                <th scope="col">Эпик</th>
                <th scope="col">Статус в трекере</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <Link
                      to={link(
                        generatePath(routePaths.taskDetail, {
                          taskId: row.id,
                        }),
                      )}
                    >
                      {[row.key, row.title].filter(Boolean).join(' · ') ||
                        'Открыть эпик'}
                    </Link>
                  </th>
                  <td>{row.status.name}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </>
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
          {query.isFetchNextPageError ? 'следующую страницу' : 'эпики'}.{' '}
          <Button
            view="outlined"
            size="m"
            type="button"
            onClick={() => {
              void (query.isFetchNextPageError
                ? query.fetchNextPage()
                : query.refetch())
            }}
          >
            Повторить
          </Button>
        </p>
      )}
      {query.hasNextPage && !query.isFetchNextPageError && (
        <Button
          view="flat"
          size="m"
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => {
            void query.fetchNextPage()
          }}
        >
          Ещё эпики
        </Button>
      )}
      {pages.some((page) => page.access_limited) && (
        <RestrictedResults access_limited />
      )}
    </section>
  )
}
