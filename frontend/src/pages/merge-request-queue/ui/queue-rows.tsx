import { Button } from '@gravity-ui/uikit'
import { generatePath, useSearchParams } from 'react-router'
import { ActivityTime, ActorKindBadge, SourceLink } from '@/entities/activity'
import { ReviewWaitDetails } from '@/entities/merge-request'
import type {
  components,
  MergeRequestListParams,
  OpenCodes,
} from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'
import type { RetroEvidenceSelection } from './retro-create'

type MergeRequest = OpenCodes<components['schemas']['MergeRequest']>

export function QueueRows({
  requests,
  labelledBy,
  sort,
  startRetro,
}: {
  requests: MergeRequest[]
  labelledBy: string
  sort: MergeRequestListParams['sort']
  startRetro?: (evidence: RetroEvidenceSelection) => void
}) {
  const [params] = useSearchParams()
  const scope = technicalScope(params)
  return (
    <div className="cp-surface cp-mr-queue__table-wrap">
      <table
        className="cp-mr-queue__table"
        role="table"
        aria-labelledby={labelledBy}
      >
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col">MR</th>
            <th scope="col">Репозиторий</th>
            <th scope="col">Автор</th>
            <th scope="col">Начало ожидания</th>
            <th
              scope="col"
              aria-sort={
                sort === '-wait'
                  ? 'descending'
                  : sort === 'wait'
                    ? 'ascending'
                    : undefined
              }
            >
              Ожидание
            </th>
            <th scope="col">Действие</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {requests.map((mr) => {
            const key = mr.iid === null ? '' : `!${String(mr.iid)} · `
            const start = mr.review_wait?.since ?? mr.ready_at
            const search = new URLSearchParams(scope)
            search.set('head_sha', mr.head_sha)
            const summary = {
              pathname: generatePath(routePaths.mergeRequestSummary, {
                mr: encodeURIComponent(mr.id),
              }),
              search: search.toString(),
            }
            return (
              <tr key={mr.id} role="row">
                <th scope="row" role="rowheader">
                  <InspectionLink id={`${labelledBy}-mr-${mr.id}`} to={summary}>
                    {key}
                    {mr.title ?? 'Запрос на слияние'}
                  </InspectionLink>
                </th>
                <td role="cell">
                  <span
                    className="cp-mr-queue__mobile-label"
                    aria-hidden="true"
                  >
                    Репозиторий
                  </span>
                  {mr.area.display_name || 'Название не передано'}
                </td>
                <td role="cell">
                  <span
                    className="cp-mr-queue__mobile-label"
                    aria-hidden="true"
                  >
                    Автор
                  </span>
                  {mr.author.display_name ?? 'Имя не передано'}{' '}
                  {mr.author.kind !== 'unknown' && (
                    <ActorKindBadge kind={mr.author.kind} />
                  )}
                </td>
                <td role="cell">
                  <span
                    className="cp-mr-queue__mobile-label"
                    aria-hidden="true"
                  >
                    Начало ожидания
                  </span>
                  {start ? (
                    <>
                      <ActivityTime instant={start} />
                      <small className="cp-mr-queue__subline">
                        {mr.review_wait?.fallback_open
                          ? 'Открыт MR'
                          : 'Готов к ревью'}
                      </small>
                    </>
                  ) : (
                    'Нет даты начала'
                  )}
                </td>
                <td role="cell">
                  <span
                    className="cp-mr-queue__mobile-label"
                    aria-hidden="true"
                  >
                    Ожидание
                  </span>
                  <ReviewWaitDetails wait={mr.review_wait} showKind={false} />
                </td>
                <td role="cell">
                  {mr.source_url ? (
                    <SourceLink url={mr.source_url}>
                      {mr.review_wait?.kind === 'no_reviewer'
                        ? 'Назначить ревьюера в источнике'
                        : 'Открыть обсуждение в источнике'}
                    </SourceLink>
                  ) : (
                    'Ссылка на источник недоступна'
                  )}
                  {startRetro &&
                    (mr.review_wait?.kind === 'no_reviewer' ||
                      mr.review_wait?.kind === 'awaiting_first_response') && (
                      <div className="cp-retro__row-action">
                        <Button
                          onClick={() => {
                            startRetro({
                              id: mr.id,
                              title: mr.title ?? 'Запрос на слияние',
                            })
                          }}
                          aria-label={`Создать эксперимент по MR «${mr.title ?? 'Запрос на слияние'}»`}
                        >
                          Создать эксперимент
                        </Button>
                      </div>
                    )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
