import { EmptyState, SectionDivider } from '@/shared/ui'
import { formatTime, latestPoint, seriesKey } from '../model/metrics'
import type { ReportBlockProps } from '../model/metrics'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { MetricRows } from './metric-rows'
import { MetricCard } from './metric-block'

const completenessMetrics = new Set(['T38', 'T39', 'T41', 'T42'])

export function CompletenessBlock({ block }: { block: ReportBlockProps }) {
  const visual = useVisualMode()
  const { report, metadata } = block
  const series = report.metrics.filter(({ metric_id }) =>
    completenessMetrics.has(metric_id),
  )
  const freshness = report.metrics.filter(
    ({ metric_id }) => metric_id === 'T40',
  )
  const timeZone = metadata?.timeZone ?? 'UTC'
  const watermarks =
    block.projectIds?.length || report.access_limited
      ? []
      : (metadata?.watermarks ?? [])
  return (
    <>
      <section
        className="cp-team-report__block"
        aria-labelledby="team-report-completeness"
      >
        <SectionDivider id="team-report-completeness">
          Полнота данных
        </SectionDivider>
        {series.length ? (
          <MetricRows block={block} series={series} />
        ) : (
          <EmptyState title="Нет данных о полноте за этот период." />
        )}
      </section>
      <section
        className="cp-team-report__block"
        aria-labelledby="team-report-freshness"
      >
        <SectionDivider id="team-report-freshness">
          Свежесть данных
        </SectionDivider>
        {watermarks.length > 0 && (
          <ul
            className="cp-surface cp-team-report__watermarks"
            aria-label="Отметки загрузки источников"
          >
            {watermarks.map((watermark, index) => (
              <li key={index}>
                Отметка загрузки (watermark):{' '}
                {watermark ? (
                  <time dateTime={watermark}>
                    {formatTime(watermark, timeZone)}
                  </time>
                ) : (
                  'неизвестна'
                )}
              </li>
            ))}
          </ul>
        )}
        {freshness.length ? (
          <div className={visual ? 'cp-metric-panel' : 'cp-team-report__cards'}>
            {freshness.map((item) => {
              const value = latestPoint(item)?.value
              const isSuccessAge = item.estimator === 'last_success_age'
              const sourceDate =
                (isSuccessAge ||
                  (item.estimator === 'lag' && !watermarks.length)) &&
                value?.state === 'ASSESSED' &&
                value.unit === 'seconds' &&
                value.value !== null
                  ? new Date(
                      Date.parse(report.revision.as_of) - value.value * 1000,
                    )
                  : null
              return (
                <MetricCard key={seriesKey(item)} block={block} series={item}>
                  {sourceDate && Number.isFinite(sourceDate.getTime()) && (
                    <p>
                      {isSuccessAge
                        ? 'Самая ранняя из последних успешных синхронизаций:'
                        : 'Самая ранняя отметка загрузки (watermark):'}{' '}
                      {value?.value === 0 && 'не ранее '}
                      <time dateTime={sourceDate.toISOString()}>
                        {formatTime(sourceDate.toISOString(), timeZone)}
                      </time>
                    </p>
                  )}
                </MetricCard>
              )
            })}
          </div>
        ) : (
          <EmptyState title="Нет измерений свежести за этот период." />
        )}
      </section>
    </>
  )
}
