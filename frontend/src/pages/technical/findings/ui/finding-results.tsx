import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useOutletContext } from 'react-router'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, findingPages, listBaselines } from '@/shared/api'
import type { ApiClient, FindingListParams } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  EmptyState,
  ErrorState,
  LoadMoreRows,
  LoadingState,
  useInspectionPageCount,
  useInspectionReturn,
  UnavailableRedirect,
} from '@/shared/ui'
import { FindingLifecycle } from './finding-lifecycle'
import { FindingTable } from './finding-table'

export function FindingResults({
  api,
  params,
}: {
  api: ApiClient
  params: FindingListParams
}) {
  const query = useInfiniteQuery({
    ...findingPages(api, params),
    refetchOnMount: 'always',
  })
  const current = useOutletContext<CurrentUser>()
  const catalog = useQuery({
    ...listBaselines(api, params.project_id ?? ''),
    enabled: Boolean(params.project_id) && current.actions.includes('ci.read'),
    refetchOnMount: 'always',
  })
  const componentNames = new Map(
    (catalog.isSuccess && catalog.isFetchedAfterMount
      ? (catalog.data.components ?? [])
      : []
    ).map(({ id, path_prefix }) => [id, path_prefix || 'Весь репозиторий']),
  )
  const returnPageCount = useInspectionPageCount()
  const { error, fetchNextPage, isFetching } = query
  const pageCount = query.data?.pages.length ?? 0
  const restoringPages =
    query.isFetchedAfterMount &&
    query.hasNextPage &&
    !query.isError &&
    pageCount < returnPageCount
  useEffect(() => {
    if (restoringPages && !isFetching) {
      void fetchNextPage({ cancelRefetch: false })
    }
  }, [restoringPages, isFetching, fetchNextPage])

  // Source access can change while a finding detail is open.
  const waiting = !query.isFetchedAfterMount || restoringPages
  const unavailable =
    error instanceof ApiError &&
    (error.kind === 'forbidden' || error.kind === 'not-found')
  const pages =
    !waiting && !unavailable && (query.isSuccess || query.isFetchNextPageError)
      ? query.data.pages
      : undefined
  useInspectionReturn(pages !== undefined)

  if (waiting)
    return (
      <LoadingState minHeight={360} blocks={[{ width: '100%', height: 360 }]} />
    )
  if (unavailable) {
    return <UnavailableRedirect error={error} />
  }

  const lifecycle = pages?.[0]?.lifecycle
  const findings = [
    ...new Map(
      pages?.flatMap(({ data }) =>
        data.map((finding) => [finding.id, finding] as const),
      ),
    ).values(),
  ]
  const limited =
    pages?.some(
      ({ access_limited, access_notes }) =>
        access_limited || access_notes.length > 0,
    ) ?? false
  const loadMore = () => void query.fetchNextPage({ cancelRefetch: false })

  return (
    <>
      <RestrictedResults access_limited={limited} />
      {lifecycle && (
        <FindingLifecycle lifecycle={lifecycle} pageCount={pageCount} />
      )}
      <div tabIndex={-1} aria-label="Результаты поиска">
        {findings.length > 0 && (
          <FindingTable
            findings={findings}
            pageCount={pageCount}
            componentNames={componentNames}
          />
        )}
        {pages && !findings.length && !query.hasNextPage && (
          <EmptyState
            reason="filters"
            align="center"
            title={
              limited
                ? 'Нет доступных находок по фильтру'
                : 'По фильтру находок нет'
            }
          />
        )}
        {query.hasNextPage && !query.isFetchNextPageError && (
          <LoadMoreRows
            label="Страницы находок"
            buttonLabel="Ещё"
            received={limited ? undefined : findings.length}
            loading={query.isFetching}
            onLoad={loadMore}
          />
        )}
      </div>
      {query.isError && (
        <ErrorState
          reason={
            query.isFetchNextPageError
              ? 'Не удалось загрузить следующие находки'
              : 'Не удалось загрузить находки'
          }
          retrying={query.isFetching}
          onRetry={
            query.isFetchNextPageError ? loadMore : () => void query.refetch()
          }
        />
      )}
    </>
  )
}
