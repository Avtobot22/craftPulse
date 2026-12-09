import { generatePath, useSearchParams } from 'react-router'
import { CommitSha } from '@/entities/check-report'
import { RestrictedResults } from '@/entities/result-access'
import type { components, OpenCodes } from '@/shared/api'
import {
  contractLabel,
  routePaths,
  technicalLabels,
  technicalScope,
} from '@/shared/config'
import { DataTable, EmptyState, InspectionLink } from '@/shared/ui'

type Comparison = OpenCodes<components['schemas']['TechnicalComparison']>

export function ComparisonResult({ comparison }: { comparison: Comparison }) {
  const [search] = useSearchParams()
  const context = technicalScope(search)
  context.set('base_sha', comparison.base.sha)
  context.set('head_sha', comparison.head.sha)
  const kind = search.get('analysis_kind')
  if (kind) context.set('analysis_kind', kind)
  const { base, head, comparable, incomparable_reasons, factors } = comparison

  return (
    <>
      <div className="cp-comparison-reports">
        {[
          { label: 'База', report: base },
          { label: 'Текущая версия', report: head },
        ].map(({ label, report }) => (
          <section key={label} className="cp-surface cp-detail-panel">
            <h2>{label}</h2>
            <CommitSha sha={report.sha} />
            <p>
              {report.report_id ? (
                <>
                  Отчёт <code>{report.report_id}</code>
                </>
              ) : (
                'Отчёт отсутствует'
              )}
            </p>
          </section>
        ))}
      </div>
      <RestrictedResults
        access_limited={comparison.access_limited}
        access_notes={comparison.access_notes}
      />
      {!comparable ? (
        <section className="cp-surface cp-detail-panel">
          <h2>Результаты несопоставимы</h2>
          {incomparable_reasons.length === 0 && <p>Причина не указана.</p>}
          <ul>
            {incomparable_reasons.map((reason) => (
              <li key={reason}>
                {contractLabel(technicalLabels.incomparableReason, reason)}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section>
          <h2>Факторы изменения</h2>
          {factors.length === 0 ? (
            <EmptyState
              reason="filters"
              title="Нет доступных факторов изменения."
            />
          ) : (
            <DataTable label="Факторы изменения">
              <thead>
                <tr>
                  <th scope="col">Фактор</th>
                  <th scope="col">Новые</th>
                  <th scope="col">Устранённые</th>
                  <th scope="col">Находки</th>
                </tr>
              </thead>
              <tbody>
                {factors.map((factor) => (
                  <tr key={factor.factor}>
                    <th scope="row">
                      {contractLabel(
                        technicalLabels.comparisonFactor,
                        factor.factor,
                      )}
                    </th>
                    <td>{factor.new_count ?? 'Нет данных'}</td>
                    <td>{factor.resolved_count ?? 'Нет данных'}</td>
                    <td>
                      {factor.finding_ids.length ? (
                        <ul>
                          {factor.finding_ids.map((id) => (
                            <li key={id}>
                              <InspectionLink
                                id={`factor-${factor.factor}-${id}`}
                                to={{
                                  pathname: generatePath(
                                    routePaths.findingDetail,
                                    { findingId: encodeURIComponent(id) },
                                  ),
                                  search: context.toString(),
                                }}
                              >
                                Находка {id}
                              </InspectionLink>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        'Нет доступных находок'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </section>
      )}
    </>
  )
}
