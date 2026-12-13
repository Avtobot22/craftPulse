import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { generatePath, Link } from 'react-router'
import { projectCITime } from '@/shared/api'
import type { ApiClient, ProjectCITime as CITime } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { DataTable, SingleSelect, EmptyState } from '@/shared/ui'
import { activityPeriod, shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'
import { CIDiagnostics } from './project-ci-diagnostics'
import { ProjectProduction } from './project-production'
import './project-ci-time.css'

const count = new Intl.NumberFormat('ru-RU')

function duration(seconds: number | null) {
  if (seconds === null) return 'Нет данных'
  seconds = Math.round(seconds * 100) / 100
  if (seconds < 60) return `${count.format(seconds)} с`
  const parts = []
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) parts.push(`${count.format(hours)} ч`)
  if (minutes > 0) parts.push(`${count.format(minutes)} мин`)
  if (seconds % 60 > 0) parts.push(`${count.format(seconds % 60)} с`)
  return parts.join(' ')
}

export function ProjectCITime({
  api,
  project,
  link,
  selectedPeriod,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
  selectedPeriod?: { from: string; to: string }
}) {
  const [weeks, setWeeks] = useState(8)
  const today = new Date().toISOString().slice(0, 10)
  const period = selectedPeriod ?? activityPeriod(weeks, today)
  const sectionId = selectedPeriod ? 'history-ci-time' : 'project-ci-time'
  const query = useQuery({
    ...projectCITime(api, project, period),
    refetchOnMount: 'always',
  })
  const waiting =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  return (
    <section
      className="cp-ops__panel cp-project-ci-time"
      id={sectionId}
      aria-labelledby={sectionId + '-title'}
    >
      <h2 id={sectionId + '-title'}>На что уходит время CI</h2>
      {!selectedPeriod && (
        <label>
          Период{' '}
          <SingleSelect
            aria-label="Период выполнения заданий CI"
            value={weeks}
            onValueChange={(value) => {
              setWeeks(Number(value))
            }}
            options={[
              { value: 1, content: '1 неделя' },
              { value: 4, content: '4 недели' },
              { value: 8, content: '8 недель' },
              { value: 12, content: '12 недель' },
            ]}
          />
        </label>
      )}
      <p>
        {shortDate(period.from)} –{' '}
        {shortDate(new Date(Date.parse(period.to) - 1).toISOString())} UTC.
        Сумма длительностей завершённых попыток, включая параллельные. Повтором
        считается вторая и последующие попытки задания в одной сборке.
      </p>
      {query.isError ? (
        <p role="status">
          Не удалось загрузить время заданий.{' '}
          <Button
            view="outlined"
            size="m"
            type="button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </Button>
        </p>
      ) : waiting ? (
        <p role="status">Загружаем время заданий…</p>
      ) : (
        <CITimeResults result={query.data} link={link} />
      )}
      <ProjectProduction api={api} project={project} period={period} />
    </section>
  )
}

function CITimeResults({ result, link }: { result: CITime; link: ScopeLink }) {
  return (
    <>
      {result.access_limited && (
        <p>
          Показаны данные CI из источников, доступных вам.{' '}
          <Link to={routePaths.sourceLinks}>
            Проверить привязку учётных записей
          </Link>
        </p>
      )}
      {result.incomplete_history && (
        <p>Некоторые источники передали часть истории попыток.</p>
      )}
      {result.diagnostics && (
        <CIDiagnostics
          diagnostics={result.diagnostics}
          link={link}
          formatSeconds={duration}
        />
      )}
      {result.attempts === 0 ? (
        <EmptyState title="За этот период нет доступных выполненных заданий CI." />
      ) : (
        <>
          <p>
            Длительность известна для{' '}
            <b>{count.format(result.measured_attempts)}</b> из{' '}
            <b>{count.format(result.attempts)}</b> попыток. Показано{' '}
            {count.format(result.data.length)} из{' '}
            {count.format(result.job_count)} заданий по наибольшему измеренному
            времени.
          </p>
          <DataTable label="Время выполнения по заданиям и источникам" bounded>
            <caption>Время выполнения по заданиям и источникам</caption>
            <thead>
              <tr>
                <th scope="col">Задание</th>
                <th scope="col">Измеренное время</th>
                <th scope="col">Запуски с временем / всего</th>
                <th scope="col">Повторы</th>
                <th scope="col">Время повторов</th>
                <th scope="col">Пример</th>
              </tr>
            </thead>
            <tbody>
              {result.data.map((row) => {
                const pipeline = row.example_pipeline_id
                const job = generatePath(routePaths.pipelineJob, {
                  pipelineId: pipeline,
                  jobKey: row.job_key,
                })
                return (
                  <tr key={JSON.stringify([row.area_id, row.job_key])}>
                    <th scope="row">
                      {row.job_key}
                      <small>{row.source_name}</small>
                    </th>
                    <td>{duration(row.total_seconds)}</td>
                    <td>
                      {count.format(row.measured_attempts)} /{' '}
                      {count.format(row.attempts)}
                    </td>
                    <td>{count.format(row.retries)}</td>
                    <td>
                      {duration(row.retry_seconds)}
                      {row.retries > 0 &&
                        row.measured_retries < row.retries && (
                          <small>
                            {count.format(row.measured_retries)} из{' '}
                            {count.format(row.retries)} с временем
                          </small>
                        )}
                    </td>
                    <td>
                      <Link
                        to={link(job, {
                          config_fingerprint: row.example_config_fingerprint,
                        })}
                        aria-label={`Открыть задание ${row.job_key}`}
                      >
                        Задание
                      </Link>
                      {' · '}
                      <Link
                        to={link(
                          generatePath(routePaths.pipeline, {
                            pipelineId: pipeline,
                          }),
                        )}
                        aria-label={`Открыть сборку задания ${row.job_key}`}
                      >
                        Сборка
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
        </>
      )}
    </>
  )
}
