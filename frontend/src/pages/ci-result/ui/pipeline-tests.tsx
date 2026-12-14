import { Button, Card, Text } from '@gravity-ui/uikit'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Link, useLocation, useSearchParams } from 'react-router'
import { SourceLink } from '@/entities/activity'
import type { Attempt } from '@/entities/check-report'
import { testExecutionPages } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { contractLabel } from '@/shared/config'
import {
  EventJournal,
  FactList,
  FactBar,
  SingleSelect,
  DataStateBadge,
  ErrorState,
  LoadingState,
  EmptyState,
} from '@/shared/ui'
import type { DataState } from '@/shared/ui'
import {
  isAccessError,
  testOutcome,
  testOutcomeLabels,
  testOutcomeParam,
} from '../model/pipeline'
import type { Pipeline } from '../model/pipeline'
import { PipelineTable } from './pipeline-table'
import { PipelineTechnicalValue } from './pipeline-technical-value'

const percent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 2,
})

function testState(state: string): DataState {
  switch (state) {
    case 'ASSESSED':
    case 'PROVISIONAL':
    case 'BOUNDED':
    case 'NOT_APPLICABLE':
    case 'NOT_EVALUATED':
      return state
    default:
      return 'UNKNOWN'
  }
}

export function PipelineTests({
  tests,
  junit,
}: {
  tests: Pipeline['tests']
  junit: Pipeline['reports'][number]['state'] | undefined
}) {
  const { state, passed, failed, error, skipped, distinct_cases, executions } =
    tests
  const counts = Object.entries({ passed, failed, error, skipped }).filter(
    ([, count]) => count !== null,
  )
  const denominator =
    passed !== null && failed !== null && error !== null
      ? passed + failed + error
      : null
  const passRate =
    junit === 'received' &&
    state === 'ASSESSED' &&
    passed !== null &&
    denominator !== null &&
    denominator > 0
      ? percent.format(passed / denominator)
      : null
  const junitMessage =
    junit === 'missing'
      ? 'Ожидаемый отчёт JUnit не получен.'
      : junit === 'malformed'
        ? 'Отчёт JUnit не удалось прочитать.'
        : junit === 'partial'
          ? 'Получена часть отчёта JUnit. Итоги могут измениться.'
          : junit !== 'received'
            ? 'Сведений об отчёте JUnit для этого запуска нет.'
            : counts.length === 0
              ? 'В отчёте JUnit нет доступных итогов.'
              : undefined
  return (
    <Card className="cp-surface cp-ci-panel">
      <Text as="h2" variant="subheader-2">
        Тесты
      </Text>
      <DataStateBadge state={testState(state)} />
      {junitMessage && <p>{junitMessage}</p>}
      {(counts.length > 0 || distinct_cases != null || executions != null) && (
        <FactList classicClassName="cp-ci-facts cp-ci-test-counts">
          {counts.map(([outcome, count]) => (
            <div key={outcome}>
              <dt>{contractLabel(testOutcomeLabels, outcome)}</dt>
              <dd>{count}</dd>
            </div>
          ))}
          {distinct_cases != null && (
            <div>
              <dt>Уникальные тесты</dt>
              <dd>{distinct_cases}</dd>
            </div>
          )}
          {executions != null && (
            <div>
              <dt>Выполнения</dt>
              <dd>{executions}</dd>
            </div>
          )}
          {passRate && (
            <div>
              <dt>Доля успешных без пропущенных</dt>
              <dd>
                {passRate}
                <FactBar
                  value={passed}
                  maximum={denominator}
                  label="Доля успешных без пропущенных"
                />
              </dd>
            </div>
          )}
        </FactList>
      )}
      {(junit === 'received' || junit === 'partial') && (
        <div className="cp-ci-actions">
          <TestExecutionsLink>Перейти к выполнениям тестов</TestExecutionsLink>
          {failed != null && failed > 0 && (
            <TestExecutionsLink outcome="failed">
              Показать упавшие
            </TestExecutionsLink>
          )}
          {error != null && error > 0 && (
            <TestExecutionsLink outcome="error">
              Показать ошибки
            </TestExecutionsLink>
          )}
        </div>
      )}
    </Card>
  )
}

function TestExecutionsLink({
  children,
  outcome,
}: {
  children: string
  outcome?: 'failed' | 'error'
}) {
  const [params] = useSearchParams()
  const location = useLocation()
  const state: unknown = location.state
  const next = new URLSearchParams(params)
  if (outcome) next.set(testOutcomeParam, outcome)
  else next.delete(testOutcomeParam)
  return (
    <Link
      to={{
        pathname: location.pathname,
        search: next.toString(),
        hash: '#test-executions',
      }}
      state={state}
      replace
      onClick={(event) => {
        if (
          !event.button &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        )
          document.getElementById('test-executions')?.scrollIntoView()
      }}
    >
      {children}
    </Link>
  )
}

export function PipelineTestExecutions({
  api,
  pipelineId,
  attempts,
}: {
  api: ApiClient
  pipelineId: string
  attempts: Attempt[]
}) {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  const filter = testOutcome(params.get(testOutcomeParam))
  const caseId = params.get('case_id') ?? undefined
  const requirement = params.get('requirement') ?? undefined
  const query = useInfiniteQuery(
    testExecutionPages(api, pipelineId, filter, requirement, caseId),
  )
  function selectRequirement(key?: string) {
    const next = new URLSearchParams(params)
    if (key) next.set('requirement', key)
    else next.delete('requirement')
    setParams(next, { replace: true, state })
  }
  const byId = new Map(attempts.map((attempt) => [attempt.id, attempt]))

  function selectOutcome(value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(testOutcomeParam, value)
    else next.delete(testOutcomeParam)
    setParams(next, { replace: true, state })
  }

  const denied = isAccessError(query.error)
  const rows = denied
    ? []
    : (query.data?.pages.flatMap(({ data }, page) =>
        data.map((execution, index) => {
          const attempt = execution.attempt_id
            ? byId.get(execution.attempt_id)
            : undefined
          const attemptLabel = attempt
            ? `№ ${String(attempt.attempt_no)} · ${attempt.job_key}`
            : execution.attempt_id
              ? 'Сведения о попытке недоступны'
              : 'Нет связи'
          return {
            // The API does not return an execution ID. Even identical rows can
            // represent separate report executions.
            key: `${String(page)}:${String(index)}`,
            entry: {
              id: `${String(page)}:${String(index)}`,
              state: contractLabel(testOutcomeLabels, execution.outcome),
              title: execution.test_case.key,
              note: [
                attemptLabel,
                execution.duration_ms !== null &&
                  String(execution.duration_ms) + ' мс',
              ]
                .filter(Boolean)
                .join(' · '),
              ...(execution.outcome === 'failed' ||
              execution.outcome === 'error'
                ? { tone: 'issue' as const }
                : {}),
            },
            cells: [
              <div key="case">
                <code>{execution.test_case.key}</code>
                {execution.requirement_keys?.map((key) => (
                  <Button
                    view="flat"
                    size="m"
                    key={key}
                    type="button"
                    className="cp-ci-requirement"
                    aria-label={'Выполнения для требования ' + key}
                    onClick={() => {
                      selectRequirement(key)
                    }}
                  >
                    {key}
                  </Button>
                ))}
                {execution.line_files?.length ? (
                  <details>
                    <summary>Строки, выполненные этим тестом</summary>
                    <p>
                      По именованному отчёту LCOV этой попытки. Показаны до 20
                      файлов и 32 строк каждого.
                    </p>
                    <ul>
                      {execution.line_files.map((file) => (
                        <li key={file.path}>
                          <code>{file.path}</code> · {file.total} строк ·{' '}
                          {file.lines.join(', ')}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>,
              <PipelineTechnicalValue
                key="config"
                label="Отпечаток конфигурации"
                value={execution.config_fingerprint}
              />,
              <div key="attempt">
                <SourceLink url={attempt?.source_url ?? null}>
                  {attemptLabel}
                </SourceLink>
                {attempt?.runner_class && (
                  <span className="cp-ci-runner">{attempt.runner_class}</span>
                )}
                {execution.attempt_id && (
                  <PipelineTechnicalValue
                    label="ID попытки"
                    value={execution.attempt_id}
                  />
                )}
              </div>,
              contractLabel(testOutcomeLabels, execution.outcome),
              execution.duration_ms === null
                ? 'Неизвестно'
                : `${String(execution.duration_ms)} мс`,
            ],
          }
        }),
      ) ?? [])

  return (
    <Card className="cp-surface cp-ci-panel">
      <h2 id="test-executions" tabIndex={-1}>
        Выполнения тестов
      </h2>
      {caseId && (
        <Button
          view="flat"
          size="m"
          type="button"
          onClick={() => {
            const next = new URLSearchParams(params)
            next.delete('case_id')
            setParams(next, { replace: true, state })
          }}
        >
          Все тест-кейсы сборки
        </Button>
      )}
      {requirement && (
        <p>
          Требование из разметки JUnit: <strong>{requirement}</strong>{' '}
          <Button
            view="flat"
            size="m"
            type="button"
            onClick={() => {
              selectRequirement()
            }}
          >
            Все требования
          </Button>
        </p>
      )}
      <label className="cp-ci-filter">
        Исход теста
        <SingleSelect
          value={filter ?? ''}
          onValueChange={(value) => {
            selectOutcome(value)
          }}
          options={[
            { value: '', content: 'Все исходы' },
            ...Object.entries(testOutcomeLabels).map(([outcome, label]) => ({
              value: outcome,
              content: label,
            })),
          ]}
        />
      </label>
      {query.isPending && <LoadingState />}
      {denied ? (
        <EmptyState title="Выполнения тестов недоступны." />
      ) : (
        <>
          {query.isError && (
            <ErrorState
              reason="Не удалось загрузить выполнения тестов"
              retrying={query.isFetching}
              onRetry={() => {
                if (query.isFetchNextPageError)
                  void query.fetchNextPage({ cancelRefetch: false })
                else void query.refetch()
              }}
            />
          )}
          {rows.length > 0 && (
            <EventJournal
              id={'tests-' + pipelineId}
              label="Исходы загруженных выполнений"
              disclosure="Таблица выполнений"
              entries={rows.map((r) => r.entry)}
            >
              <PipelineTable
                label="Выполнения тестов"
                columns={[
                  'Тест',
                  'Конфигурация',
                  'Попытка',
                  'Исход',
                  'Длительность',
                ]}
                rows={rows}
              />
            </EventJournal>
          )}
          {query.isSuccess && rows.length === 0 && !query.hasNextPage && (
            <EmptyState
              reason="filters"
              title={
                requirement && !filter
                  ? 'В доступных отчётах этой сборки нет выполнений с такой отметкой.'
                  : filter
                    ? 'Нет выполнений с выбранным исходом.'
                    : 'Нет данных о выполнениях тестов.'
              }
            />
          )}
          {query.hasNextPage && !query.isFetchNextPageError && (
            <Button
              size="xl"
              view="outlined"
              disabled={query.isFetching}
              onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
            >
              Загрузить ещё выполнения
            </Button>
          )}
        </>
      )}
    </Card>
  )
}
