import { generatePath, Link } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { routePaths } from '@/shared/config'
import type { TaskDetail } from '../model/task-evidence'

export function TaskProductionEvidence({
  evidence,
}: {
  evidence: NonNullable<TaskDetail['production_delivery']>
}) {
  const { release, state, from, to } = evidence
  return (
    <div role="status">
      {state === 'confirmed' && release ? (
        <p>
          Подтверждена доставка в production изменения{' '}
          <Link
            to={generatePath(routePaths.mergeRequestSummary, {
              mr: release.merge_request_id,
            })}
          >
            из связанного MR
          </Link>{' '}
          (<code>{release.sha.slice(0, 8)}</code>) · {release.environment} ·{' '}
          <ActivityTime instant={release.occurred_at} /> ·{' '}
          <SourceLink url={release.source_url}>Открыть выпуск</SourceLink>
        </p>
      ) : (
        <p>
          {state === 'not_observed'
            ? 'В доступных production-наблюдениях не найден выпуск с точным SHA связанного MR.'
            : 'По доступным данным подтвердить выпуск в production не удалось.'}
        </p>
      )}
      <p>
        Период поиска · <ActivityTime instant={from} /> —{' '}
        <ActivityTime instant={to} />
      </p>
    </div>
  )
}
