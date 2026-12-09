import { generatePath, useSearchParams } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import {
  findingRuleTitle,
  findingSeverity,
  FindingStatus,
  formatFindingLocation,
} from '@/entities/finding'
import type { components, OpenCodes } from '@/shared/api'
import {
  baselineContext,
  contractLabel,
  routePaths,
  technicalLabels,
} from '@/shared/config'
import { DataTable, InspectionLink } from '@/shared/ui'

type Finding = OpenCodes<components['schemas']['Finding']>

const columns = [
  'Правило',
  'Состояние',
  'Компонент',
  'Место',
  'Уровень',
  'Впервые замечена',
] as const

export function FindingTable({
  findings,
  pageCount,
  componentNames,
}: {
  findings: readonly Finding[]
  pageCount: number
  componentNames: ReadonlyMap<string, string>
}) {
  const [search] = useSearchParams()
  const componentScope = baselineContext(search)

  return (
    <DataTable label="Находки" className="cp-findings__table">
      <thead role="rowgroup">
        <tr role="row">
          {columns.map((column) => (
            <th role="columnheader" key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {findings.map(
          ({
            id,
            rule_id,
            finding_kind,
            location,
            component_id,
            package: pkg,
            severity,
            state,
            first_seen_at,
          }) => {
            const { mapped, native } = findingSeverity(severity)
            const title = findingRuleTitle(finding_kind, rule_id)
            return (
              <tr key={id} role="row">
                <th scope="row">
                  <InspectionLink
                    id={`findings-row-${id}`}
                    pageCount={pageCount}
                    to={{
                      pathname: generatePath(routePaths.findingDetail, {
                        findingId: encodeURIComponent(id),
                      }),
                      search: search.toString(),
                    }}
                  >
                    {title === rule_id ? <code>{rule_id}</code> : title}
                  </InspectionLink>
                  <div className="cp-findings__secondary">
                    {title !== rule_id && (
                      <>
                        <code>{rule_id}</code>
                        {', '}
                      </>
                    )}
                    {contractLabel(technicalLabels.findingKind, finding_kind)}
                  </div>
                </th>
                <td>
                  <FindingStatus state={state} />
                </td>
                <td>
                  {component_id ? (
                    <InspectionLink
                      id={`finding-component-${id}`}
                      pageCount={pageCount}
                      to={{
                        pathname: generatePath(routePaths.componentOverview, {
                          componentId: encodeURIComponent(component_id),
                        }),
                        search: componentScope.toString(),
                      }}
                    >
                      {componentNames.get(component_id) ?? 'Открыть компонент'}
                    </InspectionLink>
                  ) : (
                    'Не указан'
                  )}
                </td>
                <td>
                  {location ? (
                    <code>{formatFindingLocation(location)}</code>
                  ) : pkg && finding_kind !== 'secret' ? (
                    <code>
                      {pkg.purl}
                      {pkg.version && `, ${pkg.version}`}
                    </code>
                  ) : (
                    'Место не указано'
                  )}
                </td>
                <td>
                  <span className="cp-findings__level">
                    {mapped ?? native ?? 'Не указан'}
                  </span>
                  {(mapped ?? native) && (
                    <div className="cp-findings__secondary">
                      {mapped
                        ? 'Серьёзность craftPulse'
                        : 'Уровень инструмента'}
                    </div>
                  )}
                </td>
                <td>
                  <ActivityTime instant={first_seen_at} />
                </td>
              </tr>
            )
          },
        )}
      </tbody>
    </DataTable>
  )
}
