import { PageHeading } from '@/shared/ui'
import { ShieldCheck } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import {
  generatePath,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { ApiError, getFinding, InvalidResponse } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import {
  ErrorState,
  InspectionBack,
  LoadingState,
  SectionNavigation,
  useInspectionReturn,
  UnavailableRedirect,
} from '@/shared/ui'
import {
  findingComparisonLink,
  readFindingContext,
} from '../model/finding-links'
import { FindingDetails } from './finding-details'
import './finding-detail-page.css'

export function FindingDetailPage({ api }: { api: ApiClient }) {
  const { findingId = '' } = useParams()
  const id = findingId.toLowerCase()
  const [search] = useSearchParams()
  const context = readFindingContext(search)
  const current = useOutletContext<CurrentUser | undefined>()
  const query = useQuery({
    ...getFinding(api, id),
    refetchOnMount: 'always',
    select: (finding) => {
      if (finding.id !== id) throw new InvalidResponse()
      return finding
    },
  })
  const waiting = !query.isFetchedAfterMount && !query.isError
  const ready = query.isSuccess && !waiting
  useInspectionReturn(ready)

  if (
    query.error instanceof ApiError &&
    (query.error.kind === 'not-found' ||
      query.error.kind === 'forbidden' ||
      query.error.problem?.status === 404)
  ) {
    return <UnavailableRedirect error={query.error} />
  }
  const finding = ready ? query.data : undefined
  const exceptionSearch = new URLSearchParams(search)
  exceptionSearch.set('finding_id', id)
  exceptionSearch.set('state', 'pending')

  return (
    <article className="cp-finding-detail">
      <PageHeading
        title="Карточка находки"
        icon={ShieldCheck}
        description="Правило, проблемный участок и результаты проверки."
        footer={
          <SectionNavigation
            label="Действия и связанные результаты"
            items={
              finding
                ? [
                    ...(finding.actions.includes('create_exception')
                      ? [
                          {
                            id: 'finding-create-exception',
                            label: 'Оформить исключение',
                            to: {
                              pathname: generatePath(
                                routePaths.exceptionCreate,
                                {
                                  findingId: encodeURIComponent(finding.id),
                                },
                              ),
                              search: search.toString(),
                            },
                            inspection: true,
                          },
                        ]
                      : []),
                    ...(finding.actions.includes('review_exception')
                      ? [
                          {
                            id: 'finding-review-exception',
                            label: 'Решение ревьюера',
                            to: {
                              pathname: generatePath(routePaths.exceptions),
                              search: exceptionSearch.toString(),
                            },
                            inspection: true,
                          },
                        ]
                      : []),
                    {
                      id: 'finding-comparison',
                      label: 'Причины изменения результата',
                      to: findingComparisonLink(finding, context),
                      inspection: true,
                    },
                    ...(current?.actions.includes('mr.read') && context.summary
                      ? [
                          {
                            id: 'finding-summary',
                            label: 'Сводка MR',
                            to: context.summary,
                            inspection: true,
                          },
                        ]
                      : []),
                  ]
                : []
            }
          >
            <InspectionBack
              outlined
              fallbackTo={{
                pathname: routePaths.findings,
                search: search.toString(),
              }}
            />
          </SectionNavigation>
        }
      />
      {waiting && <LoadingState />}
      {!waiting && query.isError && (
        <ErrorState
          reason="Не удалось загрузить карточку находки"
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )}
      {finding && (
        <FindingDetails
          finding={finding}
          api={api}
          scope={context.scope}
          canReadPipeline={current?.actions.includes('ci.read') ?? false}
        />
      )}
    </article>
  )
}
