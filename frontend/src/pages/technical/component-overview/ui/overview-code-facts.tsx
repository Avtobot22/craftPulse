import { Card } from '@gravity-ui/uikit'
import { formatValue, metricReason } from '@/entities/metric'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { CodeSnapshot } from './code-snapshot'
import type { Fact, MetricId } from '../model/code-facts'
import {
  metricLabels,
  statisticOrder,
  emptyReasons,
  measuredValue,
  statistic,
  sourceName,
  volumeShare,
  sameSnapshot,
} from '../model/code-facts'
import {
  EmptyState,
  HistoryDisclosure,
  StatusTime,
  SectionCard,
  SectionTitle,
} from '@/shared/ui'
import './overview-code-facts.css'

function CodeFact({
  facts,
  id,
  compact = false,
}: {
  facts: Fact[]
  id: MetricId
  compact?: boolean
}) {
  const group = facts
    .filter((fact) => fact.metric_id === id)
    .sort(
      (a, b) =>
        (statisticOrder.get(a.estimator ?? '') ?? 4) -
        (statisticOrder.get(b.estimator ?? '') ?? 4),
    )
  const first = group[0]
  if (!first) return null

  const Heading = compact ? 'h4' : 'h3'
  const multipleSnapshots = group.some((fact) => !sameSnapshot(first, fact))
  const share = id === 'C01' ? volumeShare(group) : undefined
  const unlabelled = group.length === 1 && !first.estimator
  return (
    <li className="cp-code-facts__metric">
      <Heading>{metricLabels[id]}</Heading>
      <dl className="cp-code-facts__readings" data-single={unlabelled}>
        {group.map((fact, index) => {
          const reading = measuredValue(fact)
          const { state, numerator, denominator, reason_code } = fact.value
          const hasBasis =
            reading !== undefined &&
            numerator !== null &&
            denominator !== null &&
            denominator > 0 &&
            (id === 'C05' || id === 'C08')
          return (
            <div className="cp-code-facts__reading" key={index}>
              <dt
                className={
                  unlabelled ? 'cp-component-overview__sr-only' : undefined
                }
              >
                {multipleSnapshots && !fact.estimator
                  ? sourceName(fact)
                  : statistic(fact, group.length)}
              </dt>
              <dd
                className="cp-code-facts__number"
                data-measured={reading !== undefined}
              >
                {share !== undefined && (
                  <span
                    className="cp-code-facts__swatch"
                    data-kind={fact.estimator}
                    aria-hidden="true"
                  />
                )}
                {reading ??
                  (state === 'NOT_APPLICABLE' ? 'Неприменимо' : 'Не измерено')}
              </dd>
              {hasBasis && (
                <dd className="cp-code-facts__note">
                  {formatValue(numerator, '')} из {formatValue(denominator, '')}{' '}
                  {id === 'C05' ? 'функций' : 'строк'}
                </dd>
              )}
              {multipleSnapshots && fact.estimator && (
                <dd className="cp-code-facts__note">{sourceName(fact)}</dd>
              )}
              {state !== 'ASSESSED' &&
                (reason_code !== null || state !== 'NOT_APPLICABLE') && (
                  <dd className="cp-code-facts__note">
                    {metricReason(reason_code) ??
                      (reading
                        ? 'Предварительное значение'
                        : 'Недостаточно данных')}
                  </dd>
                )}
            </div>
          )
        })}
      </dl>
      {share !== undefined && (
        <div className="cp-code-facts__volume" aria-hidden="true">
          <span data-kind="production" style={{ flexGrow: share }} />
          <span data-kind="test" style={{ flexGrow: 1 - share }} />
        </div>
      )}
      <HistoryDisclosure
        disclosureId={`code-fact-${id}`}
        className="cp-code-facts__source"
      >
        <summary>Источник и период</summary>
        <ul>
          {group.map((fact, index) => (
            <li key={index}>
              {fact.estimator && `${statistic(fact, group.length)} · `}
              {sourceName(fact)} · с <StatusTime value={fact.window.from} /> до{' '}
              <StatusTime value={fact.window.to} />
            </li>
          ))}
        </ul>
        <p>
          Код метрики <code>{id}</code>
        </p>
      </HistoryDisclosure>
    </li>
  )
}

const functionMetrics = ['C04', 'C05', 'C06', 'C07'] as const
const duplicationMetrics = ['C08', 'C09'] as const

export function OverviewCodeFacts({
  facts,
  reason,
}: {
  facts: Fact[]
  reason: string | undefined
}) {
  const visual = useVisualMode()
  const ids = new Set(facts.map((fact) => fact.metric_id))
  const hasVolume = ids.has('C01')
  const hasFunctions = functionMetrics.some((id) => ids.has(id))
  const hasDuplicates = duplicationMetrics.some((id) => ids.has(id))
  return (
    <SectionCard
      className="cp-detail-panel cp-component-overview__section cp-code-facts"
      titleId="overview-facts-heading"
      title="Структура кода"
    >
      {!hasVolume && !hasFunctions && !hasDuplicates ? (
        <EmptyState
          title={
            (reason && Object.hasOwn(emptyReasons, reason)
              ? emptyReasons[reason]
              : undefined) ??
            'Пока нет доступных измерений. Проверьте матрицу и отчёт анализа компонента.'
          }
        />
      ) : visual ? (
        <CodeSnapshot facts={facts} />
      ) : (
        <div className="cp-code-facts__layout">
          {(hasVolume || hasDuplicates) && (
            <div className="cp-code-facts__side">
              {hasVolume && (
                <Card className="cp-surface cp-code-facts__card">
                  <ul className="cp-code-facts__metrics" role="list">
                    <CodeFact facts={facts} id="C01" />
                  </ul>
                </Card>
              )}
              {hasDuplicates && (
                <Card className="cp-surface cp-code-facts__card">
                  <SectionTitle as="h3">Дублирование</SectionTitle>
                  <ul className="cp-code-facts__metrics" role="list">
                    {duplicationMetrics.map((id) => (
                      <CodeFact key={id} facts={facts} id={id} compact />
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
          {hasFunctions && (
            <Card className="cp-surface cp-code-facts__card">
              <SectionTitle as="h3">Функции</SectionTitle>
              <ul className="cp-code-facts__metrics" role="list">
                {functionMetrics.map((id) => (
                  <CodeFact key={id} facts={facts} id={id} compact />
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </SectionCard>
  )
}
