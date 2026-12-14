import { useVisualMode } from '@/shared/lib/visual-mode'
import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { projectProduction } from '@/shared/api'
import type { ApiClient, ProjectProductionReport } from '@/shared/api'
import { JournalPlot, EventJournal, DataTable, EmptyState } from '@/shared/ui'

type Report = ProjectProductionReport
type Observation = Report['cohorts'][number]['releases'][number]
type Measure = Report['cohorts'][number]['metrics'][number]['measure']
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})
const timestamp = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})
const labels: Record<string, string> = {
  'I37:': 'Деплоев в сутки',
  'I38:p50': 'От коммита до production, p50',
  'I38:p85': 'От коммита до production, p85',
  'I39:': 'Деплои с подтверждённым сбоем',
  'I40:p50': 'Восстановление после сбоя, p50',
  'I40:p85': 'Восстановление после сбоя, p85',
  'I41:': 'Внеплановые повторные деплои',
  'I42:': 'Подтверждённые откаты',
  'I43:': 'Деплои с подтверждением проверок артефакта',
  'I46:outcome': 'Известен исход деплоя',
  'I46:changes': 'Подтверждён состав изменений',
  'I46:incidents': 'Известна связь с инцидентами',
}
const deploymentStatus: Record<string, string> = {
  succeeded: 'успех',
  failed: 'ошибка',
  canceled: 'отменён',
  unknown: 'исход неизвестен',
}

export function ProjectProduction({
  api,
  project,
  period,
}: {
  api: ApiClient
  project: string
  period: { from: string; to: string }
}) {
  const [shown, show] = useState(false)
  const query = useQuery(projectProduction(api, project, period, shown))
  return (
    <details
      onToggle={(event) => {
        show(event.currentTarget.open)
      }}
    >
      <summary>Деплои и воздействие на production</summary>
      {shown &&
        (query.isError ? (
          <p role="status">
            Не удалось загрузить данные production.{' '}
            <Button
              view="outlined"
              size="m"
              type="button"
              onClick={() => void query.refetch()}
            >
              Повторить
            </Button>
          </p>
        ) : query.isPending ? (
          <p role="status">Загружаем данные production…</p>
        ) : (
          <ProductionResults report={query.data} />
        ))}
    </details>
  )
}

function ProductionResults({ report }: { report: Report }) {
  const visual = useVisualMode()
  return (
    <>
      {report.limited && <p>Показаны данные из источников, доступных вам.</p>}
      {report.cohorts.length === 0 && report.incidents.length === 0 ? (
        <EmptyState title="За период нет доступных наблюдений production." />
      ) : (
        <>
          {report.incidents.length > 0 && (
            <section>
              <h3>Инциденты и всплески ошибок</h3>
              <p>
                Кандидаты отобраны за 48 часов до сигнала по окружению и
                затронутым сервисам.
              </p>
              <EventJournal
                id="production-incidents"
                label="Сигналы по окружениям"
                disclosure="Инциденты и связанные деплои"
                entries={report.incidents.map(
                  ({ observation: o, services }) => ({
                    id: observationKey(o),
                    at: o.at,
                    state: o.environment,
                    title: o.incident?.title ?? o.externalId,
                    note: services.map((s) => s.name).join(', '),
                  }),
                )}
              >
                {report.incidents.map(
                  ({ observation, services, candidates, candidateCount }) => (
                    <article key={observationKey(observation)}>
                      <h4>
                        <EvidenceLink url={observation.sourceURL}>
                          {observation.incident?.title ??
                            observation.externalId}
                        </EvidenceLink>
                      </h4>
                      <p>
                        {timestamp.format(Date.parse(observation.at))} UTC,{' '}
                        {observation.environment},{' '}
                        {services.map(({ name }) => name).join(', ')}
                      </p>
                      {observation.incident?.recoveredAt && (
                        <p>
                          Восстановление{' '}
                          {timestamp.format(
                            Date.parse(observation.incident.recoveredAt),
                          )}{' '}
                          UTC.
                        </p>
                      )}
                      {observation.incident?.confirmed && (
                        <p>
                          Источник подтвердил связь с деплоем{' '}
                          <code>
                            {observation.incident.confirmed.source}/
                            {observation.incident.confirmed.id}
                          </code>
                          .
                        </p>
                      )}
                      {candidates.length === 0 ? (
                        <EmptyState title="Доступных предыдущих деплоев в этом окне нет." />
                      ) : (
                        <details>
                          <summary>
                            Деплои перед сигналом —{' '}
                            {decimal.format(candidateCount)}
                          </summary>
                          {candidateCount > candidates.length && (
                            <p>Показаны {candidates.length} последних.</p>
                          )}
                          <ul>
                            {candidates.map(
                              ({ observation: release, service }) => (
                                <li key={observationKey(release)}>
                                  <b>{service.name}</b>
                                  {', '}
                                  <Release release={release} />
                                </li>
                              ),
                            )}
                          </ul>
                        </details>
                      )}
                    </article>
                  ),
                )}
              </EventJournal>
            </section>
          )}
          {report.cohorts.map((cohort) => (
            <section
              key={JSON.stringify([cohort.service.id, cohort.environment])}
            >
              <h3>
                {cohort.service.name}, {cohort.environment}
              </h3>
              <DataTable
                label={`Показатели production для ${cohort.service.name}`}
              >
                <thead>
                  <tr>
                    <th scope="col">Показатель</th>
                    <th scope="col">Значение</th>
                    <th scope="col">Наблюдения</th>
                  </tr>
                </thead>
                <tbody>
                  {cohort.metrics.map(({ id, estimator, measure }) => (
                    <tr key={id + estimator}>
                      <th scope="row">{labels[`${id}:${estimator}`] ?? id}</th>
                      <td>{formattedMeasure(measure)}</td>
                      <td>{measureDetail(measure)}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {cohort.releases.length > 0 && (
                <>
                  {visual && (
                    <JournalPlot
                      label="Исходы деплоев"
                      entries={cohort.releases.map((r) => ({
                        id: observationKey(r),
                        at: r.at,
                        title: r.source + '/' + r.externalId,
                        state:
                          deploymentStatus[r.deployment?.status ?? 'unknown'] ??
                          'Исход неизвестен',
                        ...(r.deployment?.status === 'failed'
                          ? { tone: 'issue' }
                          : {}),
                        note: r.deployment?.sourceSHA?.slice(0, 12),
                      }))}
                    />
                  )}
                  <details>
                    <summary>Последние наблюдения деплоев</summary>
                    <ul>
                      {cohort.releases.map((release) => (
                        <li key={observationKey(release)}>
                          <Release release={release} />
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              )}
            </section>
          ))}
        </>
      )}
    </>
  )
}

function observationKey(row: Observation) {
  return JSON.stringify([row.source, row.externalId])
}

function Release({ release }: { release: Observation }) {
  const d = release.deployment
  if (!d) return null
  return (
    <>
      <EvidenceLink url={release.sourceURL}>
        {release.source}/{release.externalId}
      </EvidenceLink>
      {', '}
      {timestamp.format(Date.parse(release.at))} UTC,{' '}
      {deploymentStatus[d.status] ?? d.status}
      {d.sourceSHA && (
        <>
          {', '}
          <code title={d.sourceSHA}>{d.sourceSHA.slice(0, 12)}</code>
        </>
      )}
      {d.digest && (
        <>
          {', '}
          <code title={d.digest}>{d.digest.slice(0, 19)}</code>
        </>
      )}
      {d.checksURL && (
        <>
          {', '}
          <EvidenceLink url={d.checksURL}>Проверки</EvidenceLink>
        </>
      )}
      {d.changes.length > 0 ? (
        <details>
          <summary>
            Изменения — {d.changes.length}
            {d.changesComplete ? '' : ', часть состава'}
          </summary>
          <ul>
            {d.changes.map((change) => (
              <li key={`${change.area}/${change.sha}`}>
                {change.url ? (
                  <EvidenceLink url={change.url}>
                    <code title={change.sha}>{change.sha.slice(0, 12)}</code>
                  </EvidenceLink>
                ) : (
                  <code title={change.sha}>{change.sha.slice(0, 12)}</code>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        !d.changesComplete && <p>Состав изменений неизвестен.</p>
      )}
    </>
  )
}

function EvidenceLink({ url, children }: { url: string; children: ReactNode }) {
  if (!url.startsWith('https://')) return children
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

function formattedMeasure(measure: Measure) {
  const { unit, value } = measure
  if (value === null) return 'Нет данных'
  if (unit === 'ratio') return percent.format(value)
  if (unit === 'seconds') return `${decimal.format(value / 3600)} ч`
  return decimal.format(value)
}

function measureDetail(measure: Measure) {
  const details = []
  if (measure.numerator !== null && measure.denominator !== null) {
    const known = `${decimal.format(measure.numerator)} / ${decimal.format(measure.denominator)}`
    details.push(
      measure.unit === 'deployments/day' ? `${known} дн., по импорту` : known,
    )
  } else if (measure.n) {
    details.push(
      `${decimal.format(measure.n)} ${measure.low_sample ? '(малая выборка)' : ''}`.trim(),
    )
  }
  if (measure.missing_count > 0)
    details.push(`без данных ${decimal.format(measure.missing_count)}`)
  if (measure.excluded_count > 0)
    details.push(`без восстановления ${decimal.format(measure.excluded_count)}`)
  return details.join(', ') || '—'
}
