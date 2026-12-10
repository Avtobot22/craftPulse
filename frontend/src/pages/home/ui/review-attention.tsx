import { EmptyState } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { generatePath, Link } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { ReviewWaitDetails } from '@/entities/merge-request'
import { RestrictedResults } from '@/entities/result-access'
import { listMergeRequests } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import type { ScopeLink } from '../model/operations'

const groups = {
  no_reviewer: 'Нужен ревьюер',
  awaiting_first_response: 'Нужен первый ответ человека',
}
interface Props {
  api: ApiClient
  project: string
  link: ScopeLink
}
function WaitingGroup({
  api,
  project,
  link,
  group,
}: Props & { group: keyof typeof groups }) {
  const query = useQuery({
    ...listMergeRequests(api, {
      project_id: project,
      review_wait: group,
      state: 'open',
      sort: '-wait',
      limit: 5,
    }),
    refetchOnMount: 'always',
  })
  const result =
    query.isError || (query.isFetching && !query.isFetchedAfterMount)
      ? undefined
      : query.data
  return (
    <section aria-label={groups[group]} className="cp-project-brief__group">
      <h3>{groups[group]}</h3>
      {!result ? (
        <p role="status">
          {query.isError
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
                const prefix =
                  mr.source_url &&
                  URL.parse(mr.source_url)?.pathname.includes('/pull/')
                    ? '#'
                    : '!'
                const title =
                  [mr.iid == null ? null : prefix + String(mr.iid), mr.title]
                    .filter(Boolean)
                    .join(' · ') || 'Сводка изменения'
                return (
                  <li key={mr.id}>
                    <div>
                      <Link
                        to={link(
                          generatePath(routePaths.mergeRequestSummary, {
                            mr: mr.id,
                          }),
                          { head_sha: mr.head_sha },
                        )}
                      >
                        {title}
                      </Link>
                      <small>
                        {[mr.area.display_name, mr.author.display_name]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </div>
                    <div>
                      <ReviewWaitDetails
                        wait={mr.review_wait}
                        showKind={false}
                        showBar
                      />
                      {mr.source_url && (
                        <small>
                          <SourceLink url={mr.source_url}>
                            {group === 'no_reviewer'
                              ? 'Назначить ревьюера в источнике'
                              : 'Открыть обсуждение'}
                          </SourceLink>
                        </small>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
          {result.next_cursor && (
            <Link
              to={link(routePaths.mergeRequestQueue, {
                review_wait: group,
                sort: '-wait',
              })}
            >
              Открыть всю группу →
            </Link>
          )}
          <RestrictedResults
            access_limited={result.access_limited}
            access_notes={result.access_notes}
          />
        </>
      )}
    </section>
  )
}

export function ReviewAttention(props: Props) {
  return (
    <section className="cp-ops__panel cp-ops__wide" aria-label="Что ждёт ревью">
      <h2>Что ждёт ревью</h2>
      <p>
        До пяти открытых изменений с самым долгим ожиданием в каждой группе.
        Шкала ожидания от 0 до 7 дней, точное время указано рядом.
      </p>
      <div className="cp-project-brief__review">
        <WaitingGroup {...props} group="no_reviewer" />
        <WaitingGroup {...props} group="awaiting_first_response" />
      </div>
    </section>
  )
}
