import {
  ArrowUpRight,
  Calendar,
  ChartColumn,
  CircleInfo,
  Layers,
  CirclePlay,
  CircleCheck,
  Clock,
  Percent,
  TriangleExclamation,
} from '@gravity-ui/icons'
import { Icon } from '@gravity-ui/uikit'
import { useId } from 'react'
import type { ReactNode } from 'react'
import { DataStateBadge, EmptyState } from '@/shared/ui'
import { MetricContext } from './metric-context'
import { metricNumber as number, metricReading } from '../model/reading'
import type { MetricValueProps } from './metric-value'
import './metric-point-card.css'

function metricIcon(metricId?: string, unit?: string) {
  if (metricId === 'T12') return Layers
  if (metricId === 'T04') return CirclePlay
  if (metricId === 'T05') return CircleCheck
  if (unit === 'seconds') return Clock
  if (unit && ['ratio', 'percent', '%'].includes(unit)) return Percent
  return ChartColumn
}

interface MetricPointCardProps extends Omit<MetricValueProps, 'value'> {
  title?: string
  detail?: string
  heading?: 'h3' | 'h4'
  badge?: ReactNode
  value: MetricValueProps['value'] | undefined
  period?: ReactNode
  action?: { id: string; onSelect: () => void }
  children?: ReactNode
}

export function MetricPointCard({
  title,
  detail,
  heading: Heading = 'h3',
  badge,
  metricId,
  value,
  period,
  action,
  renderValue,
  showCompleteness,
  showBreakdown,
  missingLabel = 'Пропущено',
  excludedLabel = 'Исключено',
  sampleLabel = 'В выборке',
  children,
}: MetricPointCardProps) {
  const Container = title ? 'article' : 'div'
  const headingId = useId()
  const reading = value && metricReading(value, metricId)
  const name = detail ? `${title ?? ''}, ${detail}` : title
  const icon = metricIcon(metricId, value?.unit)
  const counts: [string, string][] = []
  if (value && reading) {
    const coverage = reading.partial || showCompleteness
    if (value.n !== null) counts.push([sampleLabel, number.format(value.n)])
    if (coverage && reading.coverage) counts.push(['Охват', reading.coverage])
    if (showBreakdown) {
      counts.push(
        [
          'Числитель',
          value.numerator === null
            ? 'Нет данных'
            : number.format(value.numerator),
        ],
        [
          'Знаменатель',
          value.denominator === null
            ? 'Нет данных'
            : number.format(value.denominator),
        ],
      )
    }
    if (coverage || showBreakdown) {
      counts.push(
        [missingLabel, number.format(value.missing_count)],
        [excludedLabel, number.format(value.excluded_count)],
      )
    }
  }

  return (
    <Container
      className={
        title ? 'cp-metric-card' : 'cp-metric-card cp-metric-card--compact'
      }
      data-state={reading?.state}
      aria-labelledby={title ? headingId : undefined}
    >
      {title && (
        <header>
          <span className="cp-metric-card__icon">
            <Icon data={icon} size={20} aria-hidden />
          </span>
          <Heading id={headingId} aria-label={name}>
            {detail && <small>{title}</small>}
            {detail ?? title}
          </Heading>
          {badge}
        </header>
      )}
      {value && reading ? (
        <>
          <div className="cp-metric-card__body">
            {action && name ? (
              <button
                type="button"
                className="cp-metric-card__value"
                data-measured={reading.measured}
                id={action.id}
                aria-label={`${name}: ${reading.label}`}
                onClick={action.onSelect}
              >
                {reading.label}
                <span>
                  <Icon data={ArrowUpRight} size={18} aria-hidden />
                </span>
              </button>
            ) : (
              <div
                className="cp-metric-card__value"
                data-measured={reading.measured}
              >
                {renderValue ? renderValue(reading.label) : reading.label}
              </div>
            )}
            <div className="cp-metric-card__status">
              <DataStateBadge state={reading.state} />
              {value.low_sample && (
                <span className="cp-metric-card__low">
                  <Icon data={TriangleExclamation} size={15} aria-hidden />
                  Малая выборка
                </span>
              )}
            </div>
            {counts.length > 0 && (
              <dl className="cp-metric-card__counts">
                {counts.map(([label, amount]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{amount}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="cp-metric-card__note">
              {reading.reason && (
                <strong>
                  <Icon data={CircleInfo} size={16} aria-hidden />
                  {reading.reason}
                </strong>
              )}
              {reading.warning && <p>{reading.warning}</p>}
              {metricId && <MetricContext metric={metricId} value={value} />}
            </div>
            {children}
          </div>
          {period && (
            <footer>
              <Icon data={Calendar} size={15} aria-hidden />
              {period}
            </footer>
          )}
        </>
      ) : (
        <EmptyState reason="filters" title="Нет точек за этот период." />
      )}
    </Container>
  )
}
