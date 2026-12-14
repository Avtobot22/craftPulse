import { Flex, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { DataStateBadge } from '@/shared/ui'
import { metricNumber as number, metricReading } from '../model/reading'
import type { MetricHistory, MetricScale } from '../model/visualization'
import type { Value } from '../model/reading'
import { MetricPointCard } from './metric-point-card'
import './metric-value.css'

export interface MetricValueProps {
  value: Value
  history?: MetricHistory | undefined
  scale?: MetricScale | undefined
  metricId?: string
  showCompleteness?: boolean
  showBreakdown?: boolean
  excludedLabel?: string
  missingLabel?: string
  sampleLabel?: string
  renderValue?: (display: string) => ReactNode
}

export function MetricValue(props: MetricValueProps) {
  const visual = useVisualMode()
  return visual ? (
    <MetricPointCard {...props} />
  ) : (
    <ClassicMetricValue {...props} />
  )
}

function ClassicMetricValue({
  value,
  renderValue,
  metricId,
  showCompleteness = false,
  showBreakdown = false,
  excludedLabel = 'Исключено',
  missingLabel = 'Пропущено',
  sampleLabel = 'n',
}: MetricValueProps) {
  const { numerator, denominator, n, low_sample } = value
  const { state, partial, coverage, reason, warning, measured, label } =
    metricReading(value, metricId)
  const showCoverage = showCompleteness || partial
  return (
    <Flex
      className="cp-metric-value"
      data-measured={measured}
      direction="column"
      alignItems="flex-start"
      gap="spacing-2"
    >
      <Text className="cp-metric-value__reading" variant="header-1">
        {renderValue ? renderValue(label) : label}
      </Text>
      <DataStateBadge state={state} {...(reason ? { reason } : {})} />
      {warning && <Text>{warning}</Text>}
      {n !== null && (
        <Text>
          {sampleLabel}
          {sampleLabel === 'n' ? ' = ' : ': '}
          {number.format(n)}
        </Text>
      )}
      {showCoverage && coverage && <Text>Охват: {coverage}</Text>}
      {showBreakdown && (
        <dl className="cp-metric-value__basis">
          <dt>Числитель</dt>
          <dd>
            {numerator === null ? 'Нет данных' : number.format(numerator)}
          </dd>
          <dt>Знаменатель</dt>
          <dd>
            {denominator === null ? 'Нет данных' : number.format(denominator)}
          </dd>
          <dt>{missingLabel}</dt>
          <dd>{number.format(value.missing_count)}</dd>
          <dt>{excludedLabel}</dt>
          <dd>{number.format(value.excluded_count)}</dd>
        </dl>
      )}
      {showCoverage && !showBreakdown && (
        <Text>
          Пропущено: {number.format(value.missing_count)}. Исключено:{' '}
          {number.format(value.excluded_count)}.
        </Text>
      )}
      {low_sample && <Text>Малая выборка</Text>}
    </Flex>
  )
}
