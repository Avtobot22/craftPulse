import { useId } from 'react'
import type { components, OpenCodes } from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import { InspectionLink, EmptyState, SectionTitle } from '@/shared/ui'
import {
  findingProducerTitle,
  findingRuleTitle,
} from '../lib/finding-presentation'
import './finding-rule-breakdown.css'

export type FindingRuleBreakdownData = OpenCodes<
  components['schemas']['FindingRuleBreakdown']
>

export function FindingRuleBreakdown({
  breakdown,
  context,
  accessLimited,
}: {
  breakdown: FindingRuleBreakdownData
  context: URLSearchParams
  accessLimited?: boolean
}) {
  const heading = useId()
  const { groups, total_groups, unattributed_findings } = breakdown

  return (
    <div className="cp-rule-breakdown">
      <SectionTitle id={heading}>Правила с открытыми замечаниями</SectionTitle>
      <p>
        Учитываются открытые и впервые замеченные находки. Анализатор взят из
        наблюдения, которое показывает список находок.
      </p>
      {accessLimited && <p>Показаны замечания, доступные вам в источниках.</p>}
      {groups.length > 0 ? (
        <table aria-labelledby={heading}>
          <thead>
            <tr>
              <th scope="col">Правило</th>
              <th scope="col">Анализатор</th>
              <th scope="col">Открыто</th>
              <th scope="col">Файлы</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const {
                producer,
                rule_id,
                finding_kind,
                open_count,
                affected_files,
              } = group
              const search = technicalScope(context)
              search.set('producer', producer)
              search.set('rule_id', rule_id)
              search.set('open_only', 'true')
              const title = findingRuleTitle(finding_kind ?? '', rule_id)
              const key = `${encodeURIComponent(producer)}/${encodeURIComponent(rule_id)}`
              return (
                <tr key={key}>
                  <th scope="row">
                    <InspectionLink
                      id={`finding-rule-${key}`}
                      to={{
                        pathname: routePaths.findings,
                        search: search.toString(),
                      }}
                    >
                      {title}
                    </InspectionLink>
                    {rule_id !== title && (
                      <div>
                        <code>{rule_id}</code>
                      </div>
                    )}
                  </th>
                  <td>{findingProducerTitle(producer)}</td>
                  <td>{open_count}</td>
                  <td>{affected_files ?? 'Пути неполные'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <EmptyState title="Нет доступных открытых замечаний с указанным анализатором и правилом." />
      )}
      {total_groups > groups.length && (
        <p>
          Показано правил: {groups.length} из {total_groups}.
        </p>
      )}
      {unattributed_findings > 0 && (
        <p>
          Открытые замечания без указанного анализатора или правила:{' '}
          {unattributed_findings}.
        </p>
      )}
    </div>
  )
}
