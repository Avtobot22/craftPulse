import {
  InspectionBack,
  PageHeading,
  SectionNavigation,
  SectionTitle,
} from '@/shared/ui'
import { CodePullRequest } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import type { SubmitEvent } from 'react'
import {
  generatePath,
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
} from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { CommitSha, LastGoodResult } from '@/entities/check-report'
import { getMergeRequest } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  contractLabel,
  routePaths,
  technicalLabels,
  mergeRequestScope,
} from '@/shared/config'
import { InspectionLink } from '@/shared/ui'
import { SummaryReviewEvidence } from './summary-review-evidence'

type Summary = OpenCodes<components['schemas']['MergeRequestSummary']>

// A terminal CI run also has pipeline_state=complete when there was no
// matrix at the time. I09 counts missing reports in this visible revision.
function reportStatus(summary: Summary) {
  if (summary.pipeline_state === 'running' && !summary.ci)
    return 'Ожидаем данные CI'
  if (
    summary.pipeline_state === 'complete' ||
    summary.pipeline_state === 'reports_missing'
  ) {
    const reports = summary.expected?.missing_reports
    if (reports?.state === 'ASSESSED' && reports.unit === 'ratio') {
      const { numerator: missing, denominator: total } = reports
      if (
        total !== null &&
        missing !== null &&
        Number.isSafeInteger(total) &&
        Number.isSafeInteger(missing) &&
        total > 0 &&
        missing >= 0 &&
        missing <= total
      ) {
        const scope = summary.access_limited ? ' по доступным проверкам' : ''
        return (
          'Полных отчётов' +
          scope +
          ' · ' +
          String(total - missing) +
          ' из ' +
          String(total)
        )
      }
    }
    if (summary.access_limited) return 'Доступ к части данных ограничен'
    if (
      reports?.state === 'NOT_APPLICABLE' &&
      reports.reason_code === 'expected_reports_missing'
    ) {
      return summary.ci
        ? 'Есть данные CI. Список ожидаемых отчётов не задан.'
        : 'Список ожидаемых отчётов не задан.'
    }
  }
  return contractLabel(technicalLabels.pipelineState, summary.pipeline_state)
}

export function SummaryHeader({
  api,
  summary,
  refresh,
  refreshing = false,
}: {
  api: ApiClient
  summary?: Summary
  refresh?: () => void
  refreshing?: boolean
}) {
  const location = useLocation()
  const user = useOutletContext<CurrentUser | undefined>()
  const origin: unknown = location.state
  const replace =
    typeof origin === 'object' &&
    origin !== null &&
    'fromInspection' in origin &&
    origin.fromInspection === true
  const navigate = useNavigate()
  const query = useQuery({
    ...getMergeRequest(api, summary?.merge_request_id ?? ''),
    enabled: summary !== undefined,
    retry: false,
  })
  const mr =
    query.isSuccess &&
    !(query.isFetching && !query.isFetchedAfterMount) &&
    query.data.id === summary?.merge_request_id
      ? query.data
      : undefined
  const params = new URLSearchParams(location.search)
  const scope = mergeRequestScope(params)
  const tasks = new Map(
    (mr?.links ?? []).flatMap(({ status, to }) =>
      status === 'confirmed' && to.kind === 'task'
        ? [[to.id, to] as const]
        : [],
    ),
  )
  const pinned = params.has('revision_no') || params.has('head_sha')
  const currentHead = mr?.head_sha
  const newHead = currentHead !== undefined && currentHead !== summary?.head_sha
  const headChanged = newHead || summary?.stale_reason === 'new_head'
  const historical =
    summary?.status === 'stale' ||
    summary?.status === 'superseded' ||
    headChanged
  const currentParams = new URLSearchParams(params)
  currentParams.delete('head_sha')
  currentParams.delete('revision_no')
  if (currentHead !== undefined) currentParams.set('head_sha', currentHead)
  const canOpenCurrent =
    (pinned || newHead) &&
    (params.has('revision_no') || params.get('head_sha') !== currentHead)

  function openRevision(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const revision = new FormData(event.currentTarget).get('revision_no')
    if (typeof revision !== 'string') return
    const next = new URLSearchParams(params)
    next.delete('head_sha')
    next.set('revision_no', revision)
    void navigate({ search: next.toString() }, { replace, state: origin })
  }

  const lastGood = summary?.last_good
  const lastGoodParams = new URLSearchParams(params)
  if (lastGood) {
    lastGoodParams.set('head_sha', lastGood.head_sha)
    lastGoodParams.set('revision_no', String(lastGood.revision_no))
  }

  const heading = (
    <PageHeading
      title={
        summary
          ? `Сводка MR, ревизия ${String(summary.revision_no)}`
          : 'Сводка MR'
      }
      icon={CodePullRequest}
      description="Проверки, изменения кода и результаты ревью для этой ревизии."
      actions={
        summary && (
          <>
            {canOpenCurrent && (
              <Button
                component={Link}
                role="link"
                view="normal"
                size="xl"
                to={{ search: currentParams.toString(), hash: '' }}
                replace={replace}
                state={origin}
              >
                Открыть актуальную сводку
              </Button>
            )}
            <Button
              type="button"
              size="xl"
              view="normal"
              aria-disabled={refreshing}
              onClick={() => {
                if (refreshing) return
                refresh?.()
                void query.refetch({ cancelRefetch: false })
              }}
            >
              Обновить сводку
            </Button>
          </>
        )
      }
      footer={
        <SectionNavigation label="Возврат">
          <InspectionBack outlined />
        </SectionNavigation>
      }
    />
  )
  if (!summary) return <>{heading}</>

  return (
    <>
      {heading}
      <div className="cp-summary-header">
        {mr?.title && <SectionTitle>{mr.title}</SectionTitle>}
        {mr && (
          <div className="cp-summary-line">
            <strong>
              {[
                mr.area.display_name,
                mr.iid === null ? null : `!${String(mr.iid)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </strong>
            <span>Автор · {mr.author.display_name ?? 'Имя не передано'}</span>
            {mr.source_url && (
              <SourceLink url={mr.source_url}>
                Открыть MR в источнике
              </SourceLink>
            )}
            {mr.import_receipt_id && (
              <Link
                to={generatePath(routePaths.receipt, {
                  receiptId: mr.import_receipt_id,
                })}
              >
                Квитанция импорта MR
              </Link>
            )}
          </div>
        )}
        {mr && (
          <SummaryReviewEvidence mr={mr} scope={scope} current={!historical} />
        )}
        {tasks.size > 0 && (
          <ul
            className="cp-summary-task-list"
            aria-label="Подтверждённые задачи"
          >
            {[...tasks.values()].map((task) => {
              const title = [task.display_key, task.title]
                .filter(Boolean)
                .join(' · ')
              if (!title) return null
              return (
                <li key={task.id}>
                  {user?.actions.includes('tasks.read') ? (
                    <InspectionLink
                      id={`summary-task-${task.id}`}
                      to={{
                        pathname: generatePath(routePaths.taskDetail, {
                          taskId: task.id,
                        }),
                        search: scope.toString(),
                      }}
                    >
                      {title}
                    </InspectionLink>
                  ) : (
                    title
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <div className="cp-summary-line">
          <div>
            Отчёты по матрице · <span>{reportStatus(summary)}</span>
          </div>
          {!summary.base_sha && <span>Сопоставимой базы нет</span>}
        </div>
        {historical && (
          <div className="cp-summary-notice" role="status">
            <strong>Историческая сводка</strong>
            {headChanged && (
              <p>
                В MR появился новый коммит. Сводка относится к предыдущему
                изменению.
              </p>
            )}
            {summary.stale_reason && summary.stale_reason !== 'new_head' && (
              <p>
                Откройте актуальную сводку, чтобы проверить последнее изменение.
              </p>
            )}
          </div>
        )}
        {lastGood && lastGood.revision_no !== summary.revision_no && (
          <aside aria-label="Последний хороший результат">
            <LastGoodResult result={lastGood} />
            <Link
              to={{ search: lastGoodParams.toString(), hash: '' }}
              replace={replace}
              state={origin}
            >
              Открыть ревизию {lastGood.revision_no}
            </Link>
          </aside>
        )}
        <div className="cp-summary-line cp-summary-note">
          <span>
            {contractLabel(
              technicalLabels.publicationStatus,
              summary.publication.status,
            )}
          </span>
          {summary.publication.error_code && (
            <span>
              {contractLabel(
                technicalLabels.publicationError,
                summary.publication.error_code,
              )}
            </span>
          )}
          {summary.publication.published_at && (
            <span>
              Опубликован{' '}
              <ActivityTime instant={summary.publication.published_at} />
            </span>
          )}
        </div>
        <details className="cp-summary-technical">
          <summary>Технические сведения</summary>
          {lastGood?.revision_no === summary.revision_no && (
            <LastGoodResult result={lastGood} />
          )}
          <dl>
            <dt>ID запроса на слияние</dt>
            <dd>
              <code>{summary.merge_request_id}</code>
            </dd>
            <dt>Проверенный коммит</dt>
            <dd>
              <CommitSha sha={summary.head_sha} />
            </dd>
            {summary.base_sha && (
              <>
                <dt>Коммит сравнения</dt>
                <dd>
                  <CommitSha sha={summary.base_sha} />
                </dd>
              </>
            )}
            <dt>Режим</dt>
            <dd>Только предупреждения</dd>
            <dt>Состояние сводки</dt>
            <dd>
              {contractLabel(technicalLabels.summaryStatus, summary.status)}
            </dd>
            {summary.built_at && (
              <>
                <dt>Сводка построена</dt>
                <dd>
                  <ActivityTime instant={summary.built_at} />
                </dd>
              </>
            )}
          </dl>
          {summary.publication.external_id && (
            <p>
              ID комментария <code>{summary.publication.external_id}</code>
            </p>
          )}
          <form className="cp-summary-revision" onSubmit={openRevision}>
            <label>
              Номер ревизии{' '}
              <input
                key={summary.revision_no}
                name="revision_no"
                required
                inputMode="numeric"
                pattern="[1-9][0-9]{0,9}"
                onChange={(event) => {
                  const input = event.currentTarget
                  input.setCustomValidity(
                    Number(input.value) > 2147483647
                      ? 'Номер ревизии выходит за допустимый диапазон.'
                      : '',
                  )
                }}
                defaultValue={summary.revision_no}
              />
            </label>
            <Button view="normal" size="m" type="submit">
              Открыть ревизию
            </Button>
          </form>
        </details>
      </div>
    </>
  )
}
