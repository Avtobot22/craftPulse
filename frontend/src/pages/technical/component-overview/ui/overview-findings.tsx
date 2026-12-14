import { Card } from '@gravity-ui/uikit'
import { FindingStatus } from '@/entities/finding'
import { useVisualMode } from '@/shared/lib/visual-mode'
import {
  comparisonScale,
  MetricPointCard,
  MetricValue,
} from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import { InspectionLink, EmptyState } from '@/shared/ui'

type Count = OpenCodes<
  components['schemas']['ComponentOverview']['findings_by_state'][number]
>

function countMetric(kind: string, state: string) {
  if (kind === 'code' && state === 'open') return 'C11'
  if (
    state !== 'accepted_risk' &&
    state !== 'false_positive' &&
    state !== 'not_applicable'
  )
    return undefined
  if (kind === 'code') return 'C26'
  if (['security', 'secret', 'dependency', 'iac'].includes(kind)) return 'S35'
  return undefined
}

export function OverviewFindings({
  rows,
  search,
}: {
  rows: Count[]
  search: URLSearchParams
}) {
  const visual = useVisualMode()
  const scale = comparisonScale(rows.map((row) => row.count))
  return (
    <section
      className="cp-surface cp-detail-panel cp-component-overview__section"
      aria-labelledby="overview-findings-heading"
    >
      <h2 id="overview-findings-heading">Находки по видам и состояниям</h2>
      {rows.length === 0 ? (
        <EmptyState title="У компонента нет доступных находок. Состав проведённых проверок можно посмотреть в базовых линиях." />
      ) : (
        <ul
          className={
            visual ? 'cp-metric-panel' : 'cp-component-overview__cards'
          }
        >
          {rows.map(({ finding_kind, state, count }) => {
            const id = `overview-count-${finding_kind}-${state}`
            const kindLabel = contractLabel(
              technicalLabels.findingKind,
              finding_kind,
            )
            const stateLabel = contractLabel(
              technicalLabels.findingState,
              state,
            )
            const label = `${kindLabel}, ${stateLabel}`
            const metric = countMetric(finding_kind, state)
            const filter = new URLSearchParams(search)
            filter.set('finding_kind', finding_kind)
            filter.set('state', state)
            const canDrillDown =
              Object.hasOwn(technicalLabels.findingKind, finding_kind) &&
              Object.hasOwn(technicalLabels.findingState, state) &&
              (((count.state === 'ASSESSED' || count.state === 'PROVISIONAL') &&
                count.value !== null) ||
                (count.state === 'BOUNDED' &&
                  (count.bound?.kind === 'lower' ||
                    count.bound?.kind === 'upper')))
            const link = canDrillDown
              ? {
                  renderValue: (display: string) => (
                    <InspectionLink
                      id={id}
                      to={{
                        pathname: routePaths.findings,
                        search: filter.toString(),
                      }}
                    >
                      {display}
                      <span className="cp-component-overview__sr-only">
                        {', '}
                        {label}
                      </span>
                    </InspectionLink>
                  ),
                }
              : {}
            const details = metric && (
              <details>
                <summary>Технические сведения</summary>
                <code>{metric}</code>
              </details>
            )
            return (
              <li key={id}>
                {visual ? (
                  <MetricPointCard
                    scale={scale}
                    title={kindLabel}
                    badge={stateLabel}
                    value={count}
                    {...link}
                  >
                    {details}
                  </MetricPointCard>
                ) : (
                  <Card className="cp-surface cp-component-overview__card">
                    <div className="cp-component-overview__finding-title">
                      <h3>{kindLabel}</h3>
                      <FindingStatus state={state} />
                    </div>
                    <MetricValue value={count} {...link} />
                    {details}
                  </Card>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
