import { EmptyState, SectionTitle } from '@/shared/ui'
import { useQueries } from '@tanstack/react-query'
import { Link } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { ReviewWaitDetails, reviewDuration } from '@/entities/merge-request'
import { RestrictedResults } from '@/entities/result-access'
import { listMergeRequests } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import type { ScopeLink } from '../model/operations'

import { useVisualMode } from '@/shared/lib/visual-mode'
import { RequestInfo, Wait } from './review-overview'
const groups = {
  no_reviewer: 'Нужен ревьюер',
  awaiting_first_response: 'Нужен первый ответ человека',
}
const kinds = ['no_reviewer', 'awaiting_first_response'] as const
function waitingQuery(
  api: ApiClient,
  project: string,
  group: keyof typeof groups,
) {
  return {
    ...listMergeRequests(api, {
      project_id: project,
      review_wait: group,
      state: 'open',
      sort: '-wait',
      limit: 5,
    }),
    refetchOnMount: 'always' as const,
  }
}

interface Props {
  api: ApiClient
  project: string
  link: ScopeLink
}
export function ReviewAttention({ api, project, link }: Props) {
  const visual = useVisualMode()
  const queries = useQueries({
    queries: kinds.map((k) => waitingQuery(api, project, k)),
  })
  const pages = queries.map((q) =>
    q.isError || (q.isFetching && !q.isFetchedAfterMount) ? undefined : q.data,
  )
  const max = Math.max(
    0,
    ...pages.flatMap(
      (p) => p?.data.map((m) => m.review_wait?.wait_seconds ?? 0) ?? [],
    ),
  )

  return (
    <section
      className={
        visual
          ? 'cp-ops__panel cp-ops__wide cp-queue'
          : 'cp-ops__panel cp-ops__wide'
      }
      aria-label="Что ждёт ревью"
    >
      <SectionTitle>Что ждёт ревью</SectionTitle>
      <p>
        {visual ? (
          <>
            До пяти самых долгих ожиданий в каждой группе.{' '}
            {max > 0 && <>Общая шкала до {reviewDuration(max)}.</>}
          </>
        ) : (
          'До пяти открытых изменений с самым долгим ожиданием в каждой группе. Шкала ожидания от 0 до 7 дней, точное время указано рядом.'
        )}
      </p>
      <div className={visual ? undefined : 'cp-project-brief__review'}>
        {kinds.map((group, i) => {
          const result = pages[i]
          const more = result?.next_cursor && (
            <Link
              to={link(routePaths.mergeRequestQueue, {
                review_wait: group,
                sort: '-wait',
              })}
            >
              Открыть всю группу →
            </Link>
          )
          const action =
            group === 'no_reviewer'
              ? visual
                ? 'Назначить ревьюера'
                : 'Назначить ревьюера в источнике'
              : 'Открыть обсуждение'
          return (
            <section
              key={group}
              aria-label={groups[group]}
              className={visual ? 'cp-queue__group' : 'cp-project-brief__group'}
            >
              <header>
                <h3>
                  {groups[group]}
                  {visual && result && (
                    <span>
                      {result.data.length}
                      {result.next_cursor && '+'}
                    </span>
                  )}
                </h3>
                {visual && more}
              </header>
              {!result ? (
                <p role="status">
                  {queries[i]?.isError
                    ? 'Не удалось загрузить очередь ревью.'
                    : 'Загружаем очередь ревью…'}
                </p>
              ) : (
                <>
                  {result.data.length === 0 ? (
                    <EmptyState title="В доступной очереди таких изменений сейчас нет." />
                  ) : (
                    <ol>
                      {result.data.map((mr) => {
                        const source = mr.source_url && (
                          <SourceLink url={mr.source_url}>
                            {action}
                            {visual && ' ↗'}
                          </SourceLink>
                        )
                        return (
                          <li
                            key={mr.id}
                            className={visual ? 'cp-queue__item' : undefined}
                          >
                            <RequestInfo
                              mr={mr}
                              link={link}
                              classic={!visual}
                            />
                            {visual ? (
                              <>
                                <Wait mr={mr} max={max} />
                                <div className="cp-queue__action">{source}</div>
                              </>
                            ) : (
                              <div>
                                <ReviewWaitDetails
                                  wait={mr.review_wait}
                                  showKind={false}
                                  showBar
                                />
                                {source && <small>{source}</small>}
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ol>
                  )}
                  {!visual && more}
                  <RestrictedResults
                    access_limited={result.access_limited}
                    access_notes={result.access_notes}
                  />
                </>
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}
