import { Card } from '@gravity-ui/uikit'
import { formatValue, metricReason } from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel } from '@/shared/config'
import { EmptyState, HistoryDisclosure, StatusTime } from '@/shared/ui'
import './overview-code-facts.css'

type Fact = OpenCodes<
  components['schemas']['ComponentOverview']['facts'][number]
>

const metricLabels = {
  C01: 'Объём проанализированного кода',
  C04: 'Цикломатическая сложность функций',
  C05: 'Доля функций выше порога сложности',
  C06: 'Длина функций',
  C07: 'Число параметров функции',
  C08: 'Доля дублированных строк',
  C09: 'Группы дубликатов',
}

type MetricId = keyof typeof metricLabels

const statisticOrder = new Map([
  ['production', 0],
  ['test', 1],
  ['p50', 0],
  ['p90', 1],
  ['max', 2],
  ['above_threshold', 3],
  ['over_five', 3],
])

const estimators = {
  production: 'Основной код',
  test: 'Тестовый код',
  p50: 'Медиана',
  p90: '90-й процентиль',
  over_five: 'Функций с более чем пятью параметрами',
  max: 'Максимум',
  above_threshold: 'Длиннее порога',
}

const sources = { builtin: 'Штатная проверка', import: 'Импортированный отчёт' }

const emptyReasons: Record<string, string> = {
  code_profile_missing:
    'Для этого компонента анализ кода не настроен. Чтобы увидеть структуру кода, дубликаты и историю Git, выберите компонент с профилем анализа кода.',
  code_report_missing:
    'Профиль подтверждён. Чтобы увидеть структуру кода, нужен полный отчёт анализа этого компонента.',
}

function measuredValue({ value, metric_id, estimator }: Fact) {
  if (
    (value.unit === 'ratio' || value.unit === 'percent') &&
    (value.denominator === null || value.denominator <= 0)
  )
    return undefined

  const isLineCount =
    metric_id === 'C01' ||
    (metric_id === 'C06' && estimator !== 'above_threshold')
  const unit = value.unit === 'count' ? (isLineCount ? 'стр.' : '') : value.unit
  if (
    (value.state === 'ASSESSED' || value.state === 'PROVISIONAL') &&
    value.value !== null
  )
    return formatValue(value.value, unit)
  if (
    value.state === 'BOUNDED' &&
    (value.bound?.kind === 'lower' || value.bound?.kind === 'upper')
  ) {
    const { kind, value: bound } = value.bound
    return (
      (kind === 'lower' ? 'Не менее ' : 'Не более ') +
      formatValue(bound, unit, kind)
    )
  }
  return undefined
}

function statistic(fact: Fact, variants: number) {
  if (fact.estimator) return contractLabel(estimators, fact.estimator)
  return variants > 1 ? 'Вариант измерения не указан' : 'Значение'
}

function sourceName(fact: Fact) {
  return [contractLabel(sources, fact.source), fact.producer, fact.language]
    .filter(Boolean)
    .join(', ')
}

function sameSnapshot(first: Fact, second: Fact) {
  return (
    first.source === second.source &&
    first.producer === second.producer &&
    first.language === second.language &&
    first.window.from === second.window.from &&
    first.window.to === second.window.to
  )
}

function volumeShare(facts: Fact[]) {
  const [production, test] = facts
  if (
    facts.length !== 2 ||
    !production ||
    !test ||
    production.estimator !== 'production' ||
    test.estimator !== 'test' ||
    !sameSnapshot(production, test)
  )
    return undefined

  const [mainLines, testLines] = [production.value, test.value]
  if (
    mainLines.state !== 'ASSESSED' ||
    testLines.state !== 'ASSESSED' ||
    mainLines.unit !== 'count' ||
    testLines.unit !== 'count' ||
    mainLines.value === null ||
    testLines.value === null ||
    mainLines.value < 0 ||
    testLines.value < 0 ||
    mainLines.value + testLines.value === 0
  )
    return undefined

  return mainLines.value / (mainLines.value + testLines.value)
}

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
  const ids = new Set(facts.map((fact) => fact.metric_id))
  const hasVolume = ids.has('C01')
  const hasFunctions = functionMetrics.some((id) => ids.has(id))
  const hasDuplicates = duplicationMetrics.some((id) => ids.has(id))
  return (
    <section
      className="cp-surface cp-detail-panel cp-component-overview__section cp-code-facts"
      aria-labelledby="overview-facts-heading"
    >
      <h2 id="overview-facts-heading">Структура кода</h2>
      {!hasVolume && !hasFunctions && !hasDuplicates ? (
        <EmptyState
          title={
            (reason && Object.hasOwn(emptyReasons, reason)
              ? emptyReasons[reason]
              : undefined) ??
            'Пока нет доступных измерений. Проверьте матрицу и отчёт анализа компонента.'
          }
        />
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
                  <h3>Дублирование</h3>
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
              <h3>Функции</h3>
              <ul className="cp-code-facts__metrics" role="list">
                {functionMetrics.map((id) => (
                  <CodeFact key={id} facts={facts} id={id} compact />
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </section>
  )
}
