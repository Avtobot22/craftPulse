import { generatePath, Link } from 'react-router'
import type { ProjectCITime } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { EventJournal, FactList, FactBar, DataTable } from '@/shared/ui'
import type { ScopeLink } from '../model/operations'

type Diagnostics = NonNullable<ProjectCITime['diagnostics']>
type Timing = Diagnostics['timings'][number]
const integer = new Intl.NumberFormat('ru-RU')
const timestamp = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
})
const timings = [
  ['I11', 'wall:', 'Время работы сборки'],
  ['I11', 'end_to_end:', 'От создания до завершения'],
  ['I12', '', 'Очередь исполнителя'],
  ['I15', '', 'До первого обязательного падения'],
  ['I16', '', 'До первого прохождения обязательных заданий'],
] as const
const outcomes: Record<string, string> = {
  success: 'успех',
  failure: 'ошибка',
  timeout: 'тайм-аут',
  canceled: 'отменено',
  skipped: 'пропущено',
  manual: 'ручной запуск',
  unstable: 'нестабильно',
  unknown: 'исход неизвестен',
}

function pipeline(id: string) {
  return generatePath(routePaths.pipeline, { pipelineId: id })
}

export function CIDiagnostics({
  diagnostics,
  link,
  formatSeconds,
}: {
  diagnostics: Diagnostics
  link: ScopeLink
  formatSeconds: (value: number | null) => string
}) {
  const {
    comparable_jobs,
    flipped_jobs,
    retry_flips,
    scheduled,
    scheduled_unknown,
  } = diagnostics
  const find = (id: string, est: string) =>
    diagnostics.timings.find(
      ({ metric_id, estimator }) => metric_id === id && estimator === est,
    )
  const usageTotal = find('I13', 'total')?.measure
  const display = (row: Timing | undefined) => {
    if (!row) return 'Нет данных'
    const { measure } = row
    const format =
      measure.unit === 'count'
        ? (n: number) => integer.format(n)
        : formatSeconds
    if (measure.value !== null) return format(measure.value)
    if (measure.bound?.kind === 'lower')
      return `≥ ${format(measure.bound.value)}`
    return 'Нет данных'
  }
  return (
    <>
      {diagnostics.timings.length > 0 && (
        <>
          <DataTable
            label="Время завершённых за период сборок и их заданий"
            bounded
          >
            <caption>Время завершённых за период сборок и их заданий</caption>
            <thead>
              <tr>
                <th scope="col">Этап</th>
                <th scope="col">p50</th>
                <th scope="col">p85</th>
                <th scope="col">p95</th>
                <th scope="col">Измерено</th>
                <th scope="col">Без измерения</th>
              </tr>
            </thead>
            <tbody>
              {timings.map(([id, prefix, label]) => {
                const median = find(id, prefix + 'p50')
                return (
                  <tr key={id + prefix}>
                    <th scope="row">{label}</th>
                    {['p50', 'p85', 'p95'].map((est) => {
                      const row = find(id, prefix + est)
                      return (
                        <td key={est}>
                          {row?.example_pipeline_id ? (
                            <Link
                              to={link(pipeline(row.example_pipeline_id))}
                              aria-label={`${label}, ${est}, показать сборку`}
                            >
                              {display(row)}
                            </Link>
                          ) : (
                            display(row)
                          )}
                        </td>
                      )
                    })}
                    <td>
                      {integer.format(median?.measure.n ?? 0)}
                      {median?.measure.n && median.measure.low_sample ? (
                        <small>малая выборка</small>
                      ) : null}
                    </td>
                    <td>
                      {integer.format(median?.measure.missing_count ?? 0)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
          <p>
            Очередь учитывает только время, измеренное источником. Сборок без
            подтверждённого прохождения обязательных заданий за период:{' '}
            {display(find('I16', 'censored'))}.
          </p>
          <FactList classicClassName="cp-ops__facts">
            {(
              [
                ['first_attempts', 'Выполнение первых попыток'],
                ['retries', 'Выполнение повторов'],
                ['total', 'Общее время выполнения'],
              ] as const
            ).map(([est, label]) => {
              const duration = find('I13', est)
              return (
                <div key={est}>
                  <dt>{label}</dt>
                  <dd>
                    {display(duration)}
                    {est !== 'total' &&
                      duration?.measure.state === 'ASSESSED' &&
                      usageTotal?.state === 'ASSESSED' && (
                        <FactBar
                          label={label + ' от общего времени'}
                          value={duration.measure.value}
                          maximum={usageTotal.value}
                        />
                      )}
                  </dd>
                </div>
              )
            })}
          </FactList>
        </>
      )}
      {comparable_jobs > 0 && (
        <details open={retry_flips.length > 0}>
          <summary>
            Задания, прошедшие после падения — {integer.format(flipped_jobs)} из{' '}
            {integer.format(comparable_jobs)}
          </summary>
          <p>
            Сопоставлены попытки одного задания, конфигурации и SHA. Исход теста
            можно проверить отдельно в JUnit.
          </p>
          {retry_flips.length > 0 && (
            <EventJournal
              id="ci-recoveries"
              label="Успешные повторы по источникам"
              disclosure="Список повторных попыток"
              entries={retry_flips.map((r) => ({
                id: r.passed_id,
                at: r.passed_at,
                state: r.source_name,
                title: r.job_key + ' · ' + r.sha.slice(0, 12),
                note:
                  'Сбой № ' +
                  String(r.before) +
                  ' → успех № ' +
                  String(r.after) +
                  (r.retry_seconds !== null
                    ? ' · ' + formatSeconds(r.retry_seconds)
                    : ''),
              }))}
            >
              <ul>
                {retry_flips.map((row) => (
                  <li key={row.passed_id}>
                    <Link
                      to={link(
                        generatePath(routePaths.pipelineJob, {
                          pipelineId: row.pipeline_id,
                          jobKey: row.job_key,
                        }),
                        { config_fingerprint: row.config },
                      )}
                    >
                      {row.job_key}
                    </Link>
                    {', '}
                    {row.source_name}
                    {', '}
                    <code title={row.sha}>{row.sha.slice(0, 12)}</code>
                    {', '}
                    {timestamp.format(Date.parse(row.failed_at))} UTC, попытка{' '}
                    {row.before} упала
                    {' → '}
                    {timestamp.format(Date.parse(row.passed_at))} UTC, попытка{' '}
                    {row.after} прошла
                    {row.failure_reason && (
                      <>
                        {', '}
                        <code>{row.failure_reason}</code>
                      </>
                    )}
                    {row.retry_seconds !== null && (
                      <>
                        . Выполнение успешного повтора{' '}
                        {formatSeconds(row.retry_seconds)}
                      </>
                    )}
                    {', '}
                    <Link
                      to={{
                        ...link(pipeline(row.pipeline_id)),
                        hash: 'test-executions',
                      }}
                    >
                      JUnit в сборке
                    </Link>
                  </li>
                ))}
              </ul>
            </EventJournal>
          )}
        </details>
      )}
      {(scheduled.length > 0 || scheduled_unknown > 0) && (
        <details>
          <summary>Сборки по расписанию</summary>
          {scheduled_unknown > 0 && (
            <p>
              Сборок с неполным составом заданий:{' '}
              {integer.format(scheduled_unknown)}.
            </p>
          )}
          {scheduled.length > 0 && (
            <DataTable label="Сборки по расписанию" bounded>
              <thead>
                <tr>
                  <th scope="col">Источник и конфигурация</th>
                  <th scope="col">Исходы</th>
                  <th scope="col">p50 / p85 / p95</th>
                  <th scope="col">Измерено / всего</th>
                </tr>
              </thead>
              <tbody>
                {scheduled.map((row) => (
                  <tr key={row.example_pipeline_id}>
                    <th scope="row">
                      <Link to={link(pipeline(row.example_pipeline_id))}>
                        {row.workflow || row.source_name}
                      </Link>
                      <small>
                        {row.source_name}, {row.ref}, {row.config}
                      </small>
                    </th>
                    <td>
                      {Object.entries(row.outcomes)
                        .map(
                          ([outcome, n]) =>
                            `${outcomes[outcome] ?? outcome} ${integer.format(n)}`,
                        )
                        .join(', ')}
                    </td>
                    <td>
                      {[row.p50, row.p85, row.p95]
                        .map(formatSeconds)
                        .join(' / ')}
                    </td>
                    <td>
                      {row.timed} / {row.runs}
                      {row.timed > 0 && row.timed < 20 && (
                        <small>малая выборка</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </details>
      )}
    </>
  )
}
