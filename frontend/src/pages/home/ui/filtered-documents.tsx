import { EmptyState } from '@/shared/ui'
import { Button } from '@gravity-ui/uikit'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { routePaths } from '@/shared/config'
import { SourceLink, ActivityTime } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { filteredProjectDocuments } from '@/shared/api'
import type { ApiClient, DocumentFilter } from '@/shared/api'

export function FilteredDocuments({
  api,
  project,
  filter,
  title,
  onClose,
}: {
  api: ApiClient
  project: string
  title: string
  filter: DocumentFilter
  onClose: () => void
}) {
  const query = useInfiniteQuery({
    ...filteredProjectDocuments(api, project, filter),
    refetchOnMount: 'always',
  })
  const pages =
    query.isError || !query.isFetchedAfterMount ? [] : (query.data?.pages ?? [])
  return (
    <section
      className="cp-doc-checks__detail"
      aria-label="Выбранные документы"
      aria-live="polite"
    >
      <h4>{title}</h4>
      <Button view="flat" size="m" type="button" onClick={onClose}>
        Закрыть список
      </Button>
      {query.isError ? (
        <p>
          Не удалось загрузить документы.{' '}
          <Button
            view="outlined"
            size="m"
            type="button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </Button>
        </p>
      ) : pages.length === 0 ? (
        <p>Загружаем документы…</p>
      ) : (
        <>
          {pages[0]?.matched_count !== undefined && (
            <p>Подходящих документов: {pages[0].matched_count}</p>
          )}
          {pages[0]?.data.length === 0 && (
            <EmptyState title="В этой группе больше нет доступных документов." />
          )}
          <ul>
            {pages
              .flatMap((page) => page.data)
              .map(({ document, services: linked }) => (
                <li key={document.id}>
                  <SourceLink url={document.source_url}>
                    {document.title ?? document.path ?? 'Документ'}
                  </SourceLink>
                  <small>
                    {linked
                      .map(({ service_name }) => service_name)
                      .join(' · ') || 'Общий документ'}
                    {document.source_updated_at && (
                      <>
                        {' '}
                        · Версия {document.version_ref} от{' '}
                        <ActivityTime instant={document.source_updated_at} />
                      </>
                    )}
                    {document.open_violations != null &&
                      ' · замечаний: ' + String(document.open_violations)}
                  </small>
                </li>
              ))}
          </ul>
          {query.hasNextPage && (
            <Button
              view="flat"
              size="m"
              type="button"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Ещё документы
            </Button>
          )}
          {pages[0]?.access_limited && 'modified_before' in filter && (
            <p>
              Список учитывает права на страницы.{' '}
              <Link to={routePaths.sourceLinks}>
                Проверить подключение учётной записи Confluence
              </Link>
            </p>
          )}
          {pages[0] && (
            <RestrictedResults
              access_limited={pages[0].access_limited}
              access_notes={pages[0].access_notes}
            />
          )}
        </>
      )}
    </section>
  )
}
