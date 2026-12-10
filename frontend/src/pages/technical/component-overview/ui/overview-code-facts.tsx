import { Card } from '@gravity-ui/uikit'
import { formatValue, metricReason } from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel } from '@/shared/config'
import { StatusTime, EmptyState } from '@/shared/ui'

type Fact = OpenCodes<
  components['schemas']['ComponentOverview']['facts'][number]
>

const metricLabels = new Map([
  ['C01', 'Объём проанализированного кода'],
  ['C04', 'Цикломатическая сложность функций'],
  ['C05', 'Доля функций выше порога сложности'],
  ['C06', 'Длина функций'],
  ['C07', 'Число параметров функции'],
  ['C08', 'Доля дублированных строк'],
  ['C09', 'Группы дубликатов'],
])

const estimators = {
  production: 'Строки основного кода',
  test: 'Строки тестов',
  p50: 'Медиана',
  p90: '90-й процентиль',
  over_five: 'Функций с более чем пятью параметрами',
  max: 'Максимум',
  above_threshold: 'Функции длиннее порога',
}

const sources = { builtin: 'Штатная проверка', import: 'Импортированный отчёт' }

const emptyReasons: Record<string, string> = {
  code_profile_missing:
    'Для компонента нет подтверждённого профиля анализа кода. Откройте матрицу проверок проекта.',
  code_report_missing:
    'Профиль подтверждён. Чтобы увидеть структуру кода, нужен полный отчёт анализа этого компонента.',
}

function measuredValue(value: Fact['value']) {
  if (
    (value.state === 'ASSESSED' || value.state === 'PROVISIONAL') &&
    value.value !== null
  )
    return formatValue(value.value, value.unit)
  if (
    value.state === 'BOUNDED' &&
    (value.bound?.kind === 'lower' || value.bound?.kind === 'upper')
  ) {
    const { kind, value: bound } = value.bound
    return (
      (kind === 'lower' ? 'Не менее ' : 'Не более ') +
      formatValue(bound, value.unit, kind)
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

export function OverviewCodeFacts({
  facts,
  reason,
}: {
  facts: Fact[]
  reason: string | undefined
}) {
  const groups = [...metricLabels].flatMap(([id, title]) => {
    const group = facts.filter((fact) => fact.metric_id === id)
    return group.length > 0 ? [{ id, title, group }] : []
  })
  return (
    <section
      className="cp-surface cp-detail-panel cp-component-overview__section"
      aria-labelledby="overview-facts-heading"
    >
      <h2 id="overview-facts-heading">Структура кода</h2>
      {groups.length === 0 ? (
        <EmptyState
          title={
            (reason && Object.hasOwn(emptyReasons, reason)
              ? emptyReasons[reason]
              : undefined) ??
            'Пока нет доступных измерений. Проверьте матрицу и отчёт анализа компонента.'
          }
        />
      ) : (
        <ul className="cp-component-overview__cards">
          {groups.map(({ id, title, group }) => (
            <li key={id}>
              <Card className="cp-surface cp-component-overview__card">
                <h3>{title}</h3>
                <dl className="cp-component-overview__values">
                  {group.map((fact, index) => {
                    const value = measuredValue(fact.value)
                    return (
                      <div key={index}>
                        <dt>
                          {statistic(fact, group.length)}
                          {group.some(
                            ({ producer, source }) =>
                              producer !== fact.producer ||
                              source !== fact.source,
                          ) && (
                            <small className="cp-component-overview__note">
                              {sourceName(fact)}
                            </small>
                          )}
                        </dt>
                        <dd>{value ?? 'Не измерено'}</dd>
                        {fact.value.state !== 'ASSESSED' && (
                          <dd className="cp-component-overview__note">
                            {metricReason(fact.value.reason_code) ??
                              (value
                                ? 'Предварительное значение'
                                : 'Недостаточно данных')}
                          </dd>
                        )}
                      </div>
                    )
                  })}
                </dl>
                <details>
                  <summary>Источник и период</summary>
                  <ul>
                    {group.map((fact, index) => (
                      <li key={index}>
                        {statistic(fact, group.length)}, {sourceName(fact)} с{' '}
                        <StatusTime value={fact.window.from} /> до{' '}
                        <StatusTime value={fact.window.to} />
                      </li>
                    ))}
                  </ul>
                  <p>
                    Код метрики <code>{id}</code>
                  </p>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
