import {
  ArrowUpRight,
  Calendar,
  CircleInfo,
  TriangleExclamation,
} from '@gravity-ui/icons'
import { Icon } from '@gravity-ui/uikit'
import { useId } from 'react'
import type { ReactNode } from 'react'
import { DataStateBadge, EmptyState } from '@/shared/ui'
import { MetricGraphic } from './metric-graphic'
import { preciseReading, visualReading } from '../model/visualization'
import { MetricContext } from './metric-context'
import { metricNumber as number } from '../model/reading'
import type { MetricValueProps } from './metric-value'
import './metric-point-card.css'

interface MetricPointCardProps extends Omit<MetricValueProps, 'value'> {
  grouped?: boolean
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
  grouped,
  history,
  scale,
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
  const reading = value && visualReading(value, metricId)
  const name = detail ? `${title ?? ''}, ${detail}` : title
  const counts: [string, string][] = []
  if (value && reading) {
    const coverage =
      reading.partial ||
      showCompleteness === true ||
      value.missing_count > 0 ||
      value.excluded_count > 0
    if (reading.measured && value.state !== 'BOUNDED' && value.value !== null) {
      const precise = preciseReading(value, metricId)
      if (
        precise.replaceAll(/\s/gu, '') !== reading.label.replaceAll(/\s/gu, '')
      )
        counts.push(['Точное значение', precise])
    }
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
      <div className="cp-metric-card__summary">
        {title && (
          <Heading id={headingId} aria-label={name}>
            {detail && !grouped && <small>{title}</small>}
            {detail ?? title}
          </Heading>
        )}
        {reading &&
          (action && name ? (
            <button
              type="button"
              className="cp-metric-card__value"
              data-measured={reading.measured}
              id={action.id}
              aria-label={`${name}: ${reading.label}`}
              onClick={action.onSelect}
            >
              {reading.label}
              <span className="cp-metric-card__arrow">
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
          ))}
      </div>
      <MetricGraphic
        value={value}
        scale={scale}
        history={history}
        name={name}
        metricId={metricId}
      />
      {value && reading ? (
        <>
          <div className="cp-metric-card__body">
            <div className="cp-metric-card__status">
              {reading.state !== 'ASSESSED' && (
                <DataStateBadge state={reading.state} inline />
              )}
              {badge}
              {value.low_sample && (
                <span className="cp-metric-card__low">
                  <Icon data={TriangleExclamation} size={15} aria-hidden />
                  Малая выборка
                </span>
              )}
            </div>
            {(reading.reason ?? reading.warning) && (
              <div className="cp-metric-card__note">
                {reading.reason && (
                  <strong>
                    <Icon data={CircleInfo} size={16} aria-hidden />
                    {reading.reason}
                  </strong>
                )}
                {reading.warning && <p>{reading.warning}</p>}
              </div>
            )}
            {(counts.length > 0 || (metricId && reading.reason)) && (
              <details className="cp-metric-card__details">
                <summary>
                  <span className="cp-metric-card__calculation">Расчёт</span>
                  {value.n !== null && (
                    <span>
                      <span className="cp-metric-card__calculation"> · </span>
                      {sampleLabel}&nbsp;{number.format(value.n)}
                    </span>
                  )}
                </summary>
                {reading.state === 'ASSESSED' && (
                  <DataStateBadge state={reading.state} inline />
                )}
                <dl className="cp-metric-card__counts">
                  {counts.map(([label, amount]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{amount}</dd>
                    </div>
                  ))}
                </dl>
                {metricId && <MetricContext metric={metricId} value={value} />}
              </details>
            )}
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
        <span>
          {history ? (
            'Нет точки за выбранный шаг'
          ) : (
            <EmptyState reason="filters" title="Нет точек за этот период." />
          )}
        </span>
      )}
    </Container>
  )
}
