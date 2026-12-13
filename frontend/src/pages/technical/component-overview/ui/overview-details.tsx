import { RestrictedResults } from '@/entities/result-access'
import type { components, OpenCodes } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { OverviewFindings } from './overview-findings'
import { OverviewCodeFacts } from './overview-code-facts'
import { OverviewFunctions } from './overview-functions'
import { OverviewHistory } from './overview-history'
import { OverviewClones } from './overview-clones'

export function OverviewDetails({
  overview,
  findingsSearch,
  current,
}: {
  overview: OpenCodes<components['schemas']['ComponentOverview']>
  findingsSearch: URLSearchParams
  current: CurrentUser
}) {
  const { component } = overview
  const service = current.areas.services.find(
    ({ id }) => id === component.service_id,
  )

  return (
    <>
      <dl className="cp-surface cp-detail-panel cp-component-overview__context">
        <div>
          <dt>Компонент</dt>
          <dd>
            {component.path_prefix ? (
              <code>{component.path_prefix}</code>
            ) : (
              'Весь репозиторий'
            )}
          </dd>
        </div>
        <div>
          <dt>Сервис</dt>
          <dd>{service?.name ?? 'Название сервиса недоступно'}</dd>
        </div>
        <div>
          <dt>Репозиторий</dt>
          <dd>
            {overview.repository_name ?? 'Название репозитория недоступно'}
          </dd>
        </div>
      </dl>
      <RestrictedResults
        access_limited={overview.access_limited}
        access_notes={overview.access_notes}
        redactions={overview.redactions}
      />
      <OverviewFindings
        rows={overview.findings_by_state}
        search={findingsSearch}
      />
      {(overview.facts_reason !== 'code_profile_missing' ||
        Boolean(overview.git_histories?.length)) && (
        <OverviewHistory reports={overview.git_histories ?? []} />
      )}
      <OverviewFunctions functions={overview.measured_functions ?? []} />
      {(overview.facts_reason !== 'code_profile_missing' ||
        Boolean(overview.clone_reports?.length)) && (
        <OverviewClones reports={overview.clone_reports ?? []} />
      )}
      <OverviewCodeFacts
        facts={overview.facts}
        reason={overview.facts_reason}
      />
      <details className="cp-surface cp-detail-panel">
        <summary>Технические сведения</summary>
        <dl className="cp-component-overview__context">
          <div>
            <dt>ID компонента</dt>
            <dd>
              <code>{component.id}</code>
            </dd>
          </div>
          <div>
            <dt>ID сервиса</dt>
            <dd>
              <code>{component.service_id}</code>
            </dd>
          </div>
          <div>
            <dt>ID репозитория</dt>
            <dd>
              <code>{component.repository_area_id}</code>
            </dd>
          </div>
        </dl>
      </details>
    </>
  )
}
