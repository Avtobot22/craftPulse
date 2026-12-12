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
          (<code>{release.sha.slice(0, 8)}</code>), {release.environment},{' '}
          <ActivityTime instant={release.occurred_at} />,{' '}
          <SourceLink url={release.source_url}>Открыть выпуск</SourceLink>
        </p>
      ) : (
        <p>
          {state === 'not_observed'
            ? 'В доступных production-наблюдениях не найден выпуск с точным SHA связанного MR.'
            : 'По доступным данным подтвердить выпуск в production не удалось.'}
        </p>
      )}
      {state === 'confirmed' && release?.rolled_back && <p>Выпуск откатили.</p>}
      {state === 'confirmed' && release?.confirmed_incidents?.length ? (
        <section>
          <h3>Инциденты после выпуска</h3>
          <p>
            Причина подтверждена для выпуска целиком. В него могли войти
            изменения из нескольких задач.
          </p>
          <ul>
            {release.confirmed_incidents.map((incident, index) => (
              <li key={String(index) + incident.source_url}>
                <SourceLink url={incident.source_url}>
                  {incident.title}
                </SourceLink>{' '}
                · <ActivityTime instant={incident.occurred_at} />
                {incident.recovered_at && (
                  <>
                    {' '}
                    · восстановлено{' '}
                    <ActivityTime instant={incident.recovered_at} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p>
        Период поиска, <ActivityTime instant={from} /> —{' '}
        <ActivityTime instant={to} />
      </p>
    </div>
  )
}
