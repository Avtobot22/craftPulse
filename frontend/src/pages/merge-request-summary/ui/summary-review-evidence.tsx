import { generatePath } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { ReviewWaitDetails } from '@/entities/merge-request'
import type { components, OpenCodes } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'

export function SummaryReviewEvidence({
  mr,
  scope,
  current,
}: {
  mr: OpenCodes<components['schemas']['MergeRequest']>
  scope: URLSearchParams
  current: boolean
}) {
  return (
    <>
      {mr.review_wait && (
        <div className="cp-summary-line cp-summary-note">
          <ReviewWaitDetails wait={mr.review_wait} />
          <span>
            {mr.review_wait.event_kind === 'reviewer_assigned'
              ? 'Повторное ревью запрошено'
              : mr.review_wait.event_kind === 'ready'
                ? 'MR переведён в готовность к ревью'
                : 'Начало ожидания'}
            {' · '}
            <ActivityTime instant={mr.review_wait.since} />
          </span>
          {mr.state === 'open' &&
            mr.source_url &&
            (mr.review_wait.kind === 'awaiting_re_review' ||
              mr.review_wait.kind === 'awaiting_first_response' ||
              mr.review_wait.kind === 'no_reviewer') && (
              <SourceLink url={mr.source_url}>
                {mr.review_wait.kind === 'no_reviewer'
                  ? 'Назначить ревьюера в источнике'
                  : 'Открыть ревью в источнике'}
              </SourceLink>
            )}
        </div>
      )}
      {current && mr.failed_required_check && (
        <div className="cp-summary-line cp-summary-note">
          <strong>Обязательная проверка не прошла</strong>
          <span>
            {mr.failed_required_check.job} ·{' '}
            <ActivityTime instant={mr.failed_required_check.finished_at} />
          </span>
          <InspectionLink
            id="summary-required-check"
            to={{
              pathname: generatePath(routePaths.pipelineJob, {
                pipelineId: mr.failed_required_check.pipeline_id,
                jobKey: encodeURIComponent(mr.failed_required_check.job),
              }),
              search: new URLSearchParams({
                ...Object.fromEntries(scope),
                attempt_id: mr.failed_required_check.attempt_id,
                config_fingerprint: mr.failed_required_check.config_fingerprint,
                job_pipeline_id: mr.failed_required_check.pipeline_id,
              }).toString(),
            }}
          >
            Проверить неудачную попытку
          </InspectionLink>
        </div>
      )}
      {current && mr.review_diagnostics?.ownership_zones !== undefined && (
        <p>
          Зоны CODEOWNERS ·{' '}
          {mr.review_diagnostics.ownership_zones.join(', ') ||
            'Нет подходящей зоны'}
        </p>
      )}
      {current &&
        mr.review_diagnostics?.unresolved_discussions !== undefined &&
        mr.review_diagnostics.resolvable_discussions !== undefined && (
          <p>
            Неразрешённые обсуждения ·{' '}
            {mr.review_diagnostics.unresolved_discussions} из{' '}
            {mr.review_diagnostics.resolvable_discussions}
          </p>
        )}
    </>
  )
}
