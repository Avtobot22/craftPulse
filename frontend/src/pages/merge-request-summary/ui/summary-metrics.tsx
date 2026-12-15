import { FactList, EmptyState } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { ActivityTime } from '@/entities/activity'
import { formatValue, MetricValue, metricReason } from '@/entities/metric'
import { getPipeline } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'

type Summary = OpenCodes<components['schemas']['MergeRequestSummary']>
type Value = OpenCodes<components['schemas']['MetricValue']>

const testLabels = {
  passed: 'Прошли',
  failed: 'Упали',
  errored: 'Ошибки',
  skipped: 'Пропущены',
} satisfies Record<keyof NonNullable<Summary['tests']>, string>

const changeLabels = {
  files_changed: 'Изменённые файлы',
  lines_added: 'Добавленные строки',
  lines_removed: 'Удалённые строки',
  complexity_increased_functions: 'Функции, ставшие сложнее',
  new_clone_groups: 'Новые группы дубликатов',
} satisfies Record<keyof NonNullable<Summary['change']>, string>

const expectedLabels = {
  missing_checks: 'Проверки, которых не было',
  missing_reports: 'Отчёты, которые не получены',
} satisfies Record<keyof NonNullable<Summary['expected']>, string>

const reasonLabels: Record<string, string> = {
  ambiguous_function_identity:
    'Часть функций не удалось однозначно сопоставить с базой.',
  report_missing: 'Отчёт не включён в эту ревизию сводки.',
  absent_line_map: 'В отчёте нет привязки покрытия к строкам.',
  coverage_line_map_missing: 'В отчёте нет привязки покрытия к строкам.',
  mr_diff_missing: 'Нет доступного построчного сравнения с базой.',
  incomparable_base: 'Нет сопоставимого результата на базовом коммите.',
  expected_reports_missing: 'Список ожидаемых отчётов не задан.',
  expected_report_profile_unavailable:
    'На момент запуска не было подтверждённой матрицы.',
}

function reason(code: string | null) {
  return code && Object.hasOwn(reasonLabels, code)
    ? reasonLabels[code]
    : metricReason(code)
}

function isMeasured(value: Value) {
  return (
    ((value.state === 'ASSESSED' || value.state === 'PROVISIONAL') &&
      value.value !== null) ||
    (value.state === 'BOUNDED' &&
      (value.bound?.kind === 'lower' || value.bound?.kind === 'upper'))
  )
}

function measurement(value: Value) {
  if (
    value.state === 'BOUNDED' &&
    (value.bound?.kind === 'lower' || value.bound?.kind === 'upper')
  )
    return (
      (value.bound.kind === 'lower' ? 'Не менее ' : 'Не более ') +
      formatValue(value.bound.value, value.unit, value.bound.kind)
    )
  return value.value === null ? '' : formatValue(value.value, value.unit)
}

function MetricGroup<K extends string>({
  title,
  values,
  labels,
  empty,
}: {
  title: string
  values: Record<K, Value> | undefined
  labels: Record<K, string>
  empty: string
}) {
  const keys = Object.keys(labels) as K[]
  const measured = values ? keys.filter((key) => isMeasured(values[key])) : []
  const unavailable = values
    ? keys.filter((key) => !isMeasured(values[key]))
    : []
  return (
    <section>
      <h3>{title}</h3>
      {values && measured.length > 0 ? (
        <FactList classicClassName="cp-summary-facts">
          {measured.map((key) => (
            <div key={key}>
              <dt>{labels[key]}</dt>
              <dd>
                {measurement(values[key])}
                {values[key].state === 'PROVISIONAL' && (
                  <small>
                    {reason(values[key].reason_code) ??
                      'Предварительное значение'}
                  </small>
                )}
              </dd>
            </div>
          ))}
        </FactList>
      ) : (
        <EmptyState title={empty} />
      )}
      {values && unavailable.length > 0 && (
        <details className="cp-summary-technical">
          <summary>Почему некоторые показатели недоступны</summary>
          <ul>
            {unavailable.map((key) => (
              <li key={key}>
                {labels[key]} ·{' '}
                {reason(values[key].reason_code) ?? 'Недостаточно данных'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

export function SummaryMetrics({
  api,
  summary,
  canReadCI,
}: {
  api: ApiClient
  summary: Summary
  canReadCI: boolean
}) {
  const pipelineId = summary.ci?.pipeline_id
  const exactRun = useQuery({
    ...getPipeline(api, pipelineId ?? ''),
    enabled: canReadCI && pipelineId !== undefined,
    retry: false,
  })
  const run =
    canReadCI &&
    pipelineId &&
    exactRun.data?.id === pipelineId &&
    exactRun.data.sha === summary.head_sha
      ? exactRun.data
      : undefined
  const hasSummaryTests =
    summary.tests && Object.values(summary.tests).some(isMeasured)
  const runTests = run?.tests
  const counts = runTests && {
    passed: runTests.passed,
    failed: runTests.failed,
    errored: runTests.error,
    skipped: runTests.skipped,
  }
  const hasRunTests =
    counts && Object.values(counts).some((value) => value !== null)
  const hasRunCoverage = run?.coverage && isMeasured(run.coverage.line)
  const started = run?.started_at
  const finished = run?.finished_at
  const elapsed =
    started && finished
      ? Math.round((Date.parse(finished) - Date.parse(started)) / 1000)
      : undefined
  return (
    <>
      {started &&
        finished &&
        elapsed !== undefined &&
        Number.isFinite(elapsed) &&
        elapsed >= 0 && (
          <p>
            CI шёл {Math.floor(elapsed / 60)} мин {elapsed % 60} с · с{' '}
            <ActivityTime instant={started} /> до{' '}
            <ActivityTime instant={finished} />
          </p>
        )}
      {hasSummaryTests || !counts || !hasRunTests ? (
        <MetricGroup
          title="Тесты"
          values={summary.tests}
          labels={testLabels}
          empty={
            summary.tests
              ? 'В ревизии сводки нет результатов JUnit. Проверьте отчёт связанного запуска CI.'
              : 'Данные о тестах недоступны.'
          }
        />
      ) : (
        <section>
          <h3>Тесты связанного CI</h3>
          <p>Результаты из отчёта JUnit точного запуска для этого коммита.</p>
          <FactList classicClassName="cp-summary-facts">
            {(Object.keys(testLabels) as (keyof typeof testLabels)[]).map(
              (key) => {
                const count = counts[key]
                return count === null ? null : (
                  <div key={key}>
                    <dt>{testLabels[key]}</dt>
                    <dd>{count}</dd>
                  </div>
                )
              },
            )}
          </FactList>
        </section>
      )}
      <section>
        <h3>Покрытие изменённых строк</h3>
        <SummaryCoverage value={summary.coverage_changed_lines} />
        {hasRunCoverage &&
          run.coverage &&
          !isMeasured(summary.coverage_changed_lines) && (
            <div className="cp-summary-overall-coverage">
              <h4>Покрытие всех строк в отчёте CI</h4>
              <MetricValue value={run.coverage.line} showCompleteness />
            </div>
          )}
      </section>
      <MetricGroup
        title="Размер и структура изменения"
        values={summary.change}
        labels={changeLabels}
        empty="Для расчёта нужен доступный diff базового и проверяемого коммитов."
      />
      {summary.expected && (
        <MetricGroup
          title="Ожидаемые проверки и отчёты"
          values={summary.expected}
          labels={expectedLabels}
          empty="Состав проверок для запуска не подтверждён."
        />
      )}
    </>
  )
}

function SummaryCoverage({
  value,
}: {
  value: Summary['coverage_changed_lines']
}) {
  if (value.state === 'NOT_APPLICABLE')
    return (
      <EmptyState
        reason="inapplicable"
        title="Неприменимо. В изменении нет исполняемых строк."
      />
    )
  if (!isMeasured(value))
    return (
      <p>
        Не измерено.{' '}
        {reason(value.reason_code) ??
          'Нужны отчёт с покрытием по строкам и сопоставимый diff.'}
      </p>
    )
  return <MetricValue value={value} showCompleteness />
}
