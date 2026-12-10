import { generatePath } from 'react-router'
import type { components } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'

type History = components['schemas']['TestHistory']
const percent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})
const seconds = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
function elapsed(ms: number | undefined) {
  return ms === undefined ? '—' : seconds.format(ms / 1000) + ' с'
}

export function MonthlyCaseResults({
  report,
  context = new URLSearchParams(),
}: {
  report: History
  context?: URLSearchParams
}) {
  if (!report.cases_seen) return null
  return (
    <section
      className="cp-test-history__reliability"
      aria-label="Надёжность и скорость тестов"
    >
      <h3>Надёжность и скорость тестов</h3>
      <div className="cp-test-history__mapped">
        <p>
          Построчное измерение для {report.mapped_cases} из {report.cases_seen}{' '}
          тест-кейсов
        </p>
        <meter
          aria-label="Доля тест-кейсов с построчным измерением"
          min={0}
          max={report.cases_seen}
          value={report.mapped_cases}
        />
        <strong>
          {percent.format(report.mapped_cases / report.cases_seen)}
        </strong>
      </div>
      {report.case_profiles.length > 0 && (
        <details>
          <summary>Частота падений и самые медленные тесты</summary>
          <p>
            До десяти конфигураций с наибольшей долей падений и десяти с самым
            высоким p95. Каждая повторная попытка входит в долю, пропуски
            исключены. Число сборок помогает оценить независимость наблюдений.
          </p>
          <ul>
            {report.case_profiles.map((row) => (
              <li key={row.case_id + row.config}>
                <strong>{row.name}</strong> · {row.repository}
                {row.jobs.length > 0 && <span> · {row.jobs.join(', ')}</span>}
                {row.executions > 0 && (
                  <meter
                    min={0}
                    max={row.executions}
                    value={row.failures}
                    aria-label="Доля выполнений с ошибкой"
                  />
                )}
                <p>
                  Падения и ошибки: {row.failures} из {row.executions} (
                  {row.executions
                    ? percent.format(row.failures / row.executions)
                    : 'нет выполнений'}
                  ). Сборок: {row.runs}.
                </p>
                <p>
                  Медиана {elapsed(row.p50_ms)} · p95 {elapsed(row.p95_ms)} ·
                  максимум {elapsed(row.max_ms)}. Замеров: {row.timed}
                  {row.timed > 0 && row.timed < 5 ? ' · малая выборка' : ''}.
                </p>
                <details>
                  <summary>Конфигурация теста</summary>
                  <code style={{ overflowWrap: 'anywhere' }}>{row.config}</code>
                </details>
                <InspectionLink
                  id={`test-history-${row.case_id}-${row.config}`}
                  to={{
                    pathname: generatePath(routePaths.pipeline, {
                      pipelineId: row.latest_run,
                    }),
                    search: new URLSearchParams([
                      ...context,
                      ['case_id', row.case_id],
                    ]).toString(),
                    hash: '#test-executions',
                  }}
                >
                  Показать этот тест в последней сборке
                </InspectionLink>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
