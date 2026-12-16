import { useEffect } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { FindingStatus, formatFindingLocation } from '@/entities/finding'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, findingPages } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { documentationFinding } from '@/shared/config'
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadMoreRows,
  InspectionLink,
  LoadingState,
  useInspectionReturn,
  useInspectionPageCount,
  SectionCard,
  SectionDivider,
} from '@/shared/ui'

interface ViolationsScope {
  api: ApiClient
  serviceId: string
  search: URLSearchParams
}

export function DocumentationViolations(props: ViolationsScope) {
  return (
    <section
      className="cp-section-stack"
      aria-labelledby="documentation-violations"
    >
      <SectionDivider id="documentation-violations">
        Нарушения документации
      </SectionDivider>
      <ViolationList {...props} kind="docs" title="Документация" />
      <ViolationList {...props} kind="openapi" title="OpenAPI" />
    </section>
  )
}

function ViolationList({
  api,
  serviceId,
  search,
  kind,
  title,
}: ViolationsScope & {
  kind: 'docs' | 'openapi'
  title: string
}) {
  const query = useInfiniteQuery({
    ...findingPages(api, { service_id: serviceId, finding_kind: kind }),
    refetchOnMount: 'always',
  })
  const prefix = `documentation-violation-${kind}-`
  const returnPageCount = useInspectionPageCount(prefix)
  const { fetchNextPage, isFetching } = query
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

  const waiting =
    query.isPending || !query.isFetchedAfterMount || restoringPages
  const unavailable =
    query.error instanceof ApiError &&
    ['forbidden', 'not-found'].includes(query.error.kind)
  const pages =
    !waiting && !unavailable && (query.isSuccess || query.isFetchNextPageError)
      ? query.data.pages
      : []
  const findings = [
    ...new Map(
      pages.flatMap(({ data }) =>
        data
          .filter((finding) => finding.finding_kind === kind)
          .map((finding) => [finding.id, finding] as const),
      ),
    ).values(),
  ]
  useInspectionReturn(pages.length > 0, prefix)
  const limited = pages.some(
    ({ access_limited, access_notes }) =>
      access_limited || access_notes.length > 0,
  )
  const loadMore = () => void query.fetchNextPage({ cancelRefetch: false })

  return (
    <SectionCard
      title={title}
      titleId={`documentation-findings-${kind}`}
      titleProps={{ as: 'h3' }}
    >
      {waiting && <LoadingState />}
      {unavailable && (
        <EmptyState reason="inapplicable" title="Нарушения недоступны." />
      )}
      {query.isError && !unavailable && (
        <ErrorState
          reason={
            query.isFetchNextPageError
              ? 'Не удалось загрузить следующие нарушения'
              : 'Не удалось загрузить нарушения'
          }
          onRetry={
            query.isFetchNextPageError ? loadMore : () => void query.refetch()
          }
          retrying={query.isFetching}
        />
      )}
      <RestrictedResults access_limited={limited} />
      {findings.length > 0 && (
        <DataTable label={`Нарушения, ${title}`}>
          <thead>
            <tr>
              <th scope="col">Правило</th>
              <th scope="col">Место</th>
              <th scope="col">Состояние</th>
              <th scope="col">Основание</th>
            </tr>
          </thead>
          <tbody>
            {findings.map((finding) => (
              <tr key={finding.id}>
                <th scope="row">
                  <code>{finding.rule_id}</code>
                </th>
                <td>
                  {finding.location
                    ? formatFindingLocation(finding.location)
                    : 'Место неизвестно'}
                </td>
                <td>
                  <FindingStatus state={finding.state} />
                </td>
                <td>
                  <InspectionLink
                    id={prefix + finding.id}
                    pageCount={pageCount}
                    to={documentationFinding(search, serviceId, finding.id)}
                  >
                    Открыть основание
                    <span className="cp-service-docs__sr-only">
                      {', '}
                      {finding.rule_id}
                    </span>
                  </InspectionLink>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {pages.length > 0 && !findings.length && !query.hasNextPage && (
        <EmptyState
          reason="filters"
          title={limited ? 'Нет доступных нарушений.' : 'Нарушений нет.'}
        />
      )}
      {query.hasNextPage && !query.isFetchNextPageError && !waiting && (
        <LoadMoreRows
          label={`Страницы нарушений, ${title}`}
          buttonLabel={`Ещё нарушения ${title}`}
          received={limited ? undefined : findings.length}
          loading={query.isFetching}
          onLoad={loadMore}
        />
      )}
    </SectionCard>
  )
}
