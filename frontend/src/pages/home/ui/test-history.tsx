import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { generatePath, useSearchParams } from 'react-router'
import { testHistory } from '@/shared/api'
import type { ApiClient, components } from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import {
  FactList,
  FactBar,
  CalendarField,
  DataTable,
  EmptyState,
  InspectionLink,
  SectionTitle,
} from '@/shared/ui'
import { MonthlyCaseResults } from './monthly-case-results'
import { TestAttention } from './test-attention'
import './test-history.css'

type Sample = components['schemas']['CoverageSample']
const percent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})
const points = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
})
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
function Measurement({
  sample,
  context,
  id,
}: {
  sample: Sample
  context: URLSearchParams
  id: string
}) {
  if (sample.total <= 0) return 'Нет измеренных строк'
  const value = sample.covered / sample.total
  return (
    <InspectionLink
      id={id}
      className="cp-coverage-measurement"
      to={{
        pathname: generatePath(routePaths.pipeline, { pipelineId: sample.run }),
        search: context.toString(),
        hash: '#pipeline-coverage',
      }}
    >
      <meter aria-label="Доля покрытых строк" value={value} min={0} max={1} />
      <span>
        {percent.format(value)} ({sample.covered}/{sample.total} строк),{' '}
        {date.format(new Date(sample.at))}
      </span>
    </InspectionLink>
  )
}

export function TestHistoryPanel({
  api,
  id,
  kind,
  canMR,
  canTasks,
}: {
  api: ApiClient
  id: string
  canMR: boolean
  canTasks: boolean
  kind: 'service' | 'team' | 'project'
}) {
  const current = new Date().toISOString().slice(0, 7)
  const [params, setParams] = useSearchParams()
  const requested = params.get('test_month') ?? ''
  const month =
    /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) && requested <= current
      ? requested
      : current
  const [limit, setLimit] = useState(8)
  function setMonth(value: string) {
    const next = new URLSearchParams(params)
    next.set('test_month', value)
    setParams(next, { replace: true, preventScrollReset: true })
    setLimit(8)
  }
  const query = useQuery(
    testHistory(api, { scope_kind: kind, scope_id: id, month }),
  )
  const result = query.data
  const context = technicalScope(params)
  return (
    <section
      id="test-history"
      className="cp-ops__panel cp-test-history"
      aria-labelledby="test-history-title"
    >
      <header className="cp-test-history__header">
        <SectionTitle id="test-history-title">
          Тесты и покрытие за месяц
        </SectionTitle>
        <CalendarField
          label="Месяц"
          kind="month"
          required
          max={current}
          value={month}
          onUpdate={(nextValue) => {
            if (nextValue && nextValue <= current) setMonth(nextValue)
          }}
        />
      </header>
      {query.isError ? (
        <p role="status">
          Не удалось загрузить историю.{' '}
          <Button view="outlined" size="m" onClick={() => void query.refetch()}>
            Повторить
          </Button>
        </p>
      ) : !result ? (
        <p role="status">Загружаем отчёты CI…</p>
      ) : (
        <>
          {result.access_limited && (
            <p>Показаны только доступные вам источники и сборки.</p>
          )}
          {result.junit_runs > 0 ? (
            <>
              <FactList classicClassName="cp-test-history__stats">
                <div>
                  <dt>Сборки с JUnit</dt>
                  <dd>{result.junit_runs}</dd>
                </div>
                <div>
                  <dt>Уникальные тест-кейсы</dt>
                  <dd>{result.cases_seen}</dd>
                </div>
                <div>
                  <dt>Впервые видны в CI</dt>
                  <dd>
                    {result.new_cases}
                    <FactBar
                      label="Впервые видны среди уникальных тестов"
                      value={result.new_cases}
                      maximum={result.cases_seen}
                    />
                  </dd>
                </div>
                <div data-failures={result.failing_cases > 0 || undefined}>
                  <dt>Хотя бы раз упали</dt>
                  <dd>
                    {result.failing_cases}
                    <FactBar
                      label="Упали среди уникальных тестов"
                      value={result.failing_cases}
                      maximum={result.cases_seen}
                    />
                  </dd>
                </div>
              </FactList>
              <p>
                Первое появление считается по доступной истории. Повторные
                попытки одного кейса учитываются один раз.
              </p>
            </>
          ) : (
            <EmptyState title="За месяц нет доступных сборок с JUnit." />
          )}
          <MonthlyCaseResults report={result} context={context} />
          <TestAttention
            key={id + month}
            api={api}
            items={result.attention}
            canMR={canMR}
            canTasks={canTasks}
          />
          {result.months.some((m) => m.runs > 0) && (
            <details>
              <summary>Появление тестов за полгода</summary>
              <p>Выберите месяц для просмотра его сборок и покрытия.</p>
              <ul>
                {result.months.map((m) => (
                  <li key={m.month}>
                    <Button
                      view="flat"
                      size="m"
                      type="button"
                      onClick={() => {
                        setMonth(m.month)
                      }}
                    >
                      {m.month}
                    </Button>{' '}
                    {m.runs ? (
                      <>
                        <meter
                          aria-label={'Новые тест-кейсы за ' + m.month}
                          min={0}
                          max={Math.max(
                            1,
                            ...result.months.map((v) => v.added),
                          )}
                          value={m.added}
                        />{' '}
                        {m.added} новых из {m.seen} уникальных
                      </>
                    ) : (
                      'Нет отчёта JUnit'
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <h3>Как изменилось покрытие строк</h3>
          {result.coverage.length === 0 ? (
            <EmptyState title="Нет полного измерения покрытия за месяц. Для расчёта нужен отчёт CI с покрытием исполняемых строк." />
          ) : (
            <>
              <p>
                Последний полный замер каждого набора файлов и конфигурации.
                Числа ведут к сборкам.
              </p>
              <DataTable label="Покрытие по источникам" bounded>
                <thead>
                  <tr>
                    <th>Источник</th>
                    <th>Предыдущий месяц</th>
                    <th>Выбранный месяц</th>
                    <th>Изменение</th>
                  </tr>
                </thead>
                <tbody>
                  {result.coverage.slice(0, limit).map((row, index) => (
                    <tr key={row.current.run + '-' + String(index)}>
                      <th scope="row">
                        {row.repository}, {row.ref}
                        {row.path && ', ' + row.path}
                        {row.producer && ', ' + row.producer}
                      </th>
                      <td>
                        {row.previous ? (
                          <Measurement
                            sample={row.previous}
                            context={context}
                            id={`coverage-previous-${String(index)}`}
                          />
                        ) : (
                          'Нет сопоставимого замера'
                        )}
                      </td>
                      <td>
                        <Measurement
                          sample={row.current}
                          context={context}
                          id={`coverage-current-${String(index)}`}
                        />
                      </td>
                      <td>
                        {row.previous &&
                        row.previous.total > 0 &&
                        row.current.total > 0
                          ? points.format(
                              100 *
                                (row.current.covered / row.current.total -
                                  row.previous.covered / row.previous.total),
                            ) + ' п. п.'
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {result.coverage.length > limit && (
                <Button
                  view="flat"
                  size="m"
                  type="button"
                  onClick={() => {
                    setLimit((n) => n + 20)
                  }}
                >
                  Ещё измерения ({result.coverage.length - limit})
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
