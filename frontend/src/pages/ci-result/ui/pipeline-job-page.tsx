import { Card, Text } from '@gravity-ui/uikit'
import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import {
  attemptEntry,
  AttemptWhen,
  CIOutcome,
  groupJobs,
} from '@/entities/check-report'
import type { Attempt, Job } from '@/entities/check-report'
import type { ApiClient } from '@/shared/api'
import { EventJournal, FactList, InspectionBack, EmptyState } from '@/shared/ui'
import {
  attemptFailure,
  attemptUsage,
  configParam,
  isAccessError,
  jobPipelineParam,
  secondsText,
} from '../model/pipeline'
import type { Pipeline } from '../model/pipeline'
import { usePipelineAttempts } from '../model/use-pipeline-attempts'
import { PipelineAttemptList } from './pipeline-attempt-list'
import { AttemptHistory, PipelineRepository } from './pipeline-overview'
import { PipelineResult } from './pipeline-result'
import { PipelineTable } from './pipeline-table'
import { PipelineTechnicalValue } from './pipeline-technical-value'

export function PipelineJobPage({ api }: { api: ApiClient }) {
  const { pipelineId = '', jobKey = '' } = useParams()
  const [params] = useSearchParams()
  const config = params.get(configParam)
  const jobPipelineId = params.get(jobPipelineParam)
  const attemptId = params.get('attempt_id')

  return (
    <PipelineResult
      api={api}
      pipelineId={pipelineId}
      title="Попытки задания CI"
      navigation={<InspectionBack outlined label="Назад к сборке" />}
    >
      {(pipeline) => (
        <JobContent
          api={api}
          pipeline={pipeline}
          jobKey={jobKey}
          config={config}
          jobPipelineId={jobPipelineId}
          attemptId={attemptId}
        />
      )}
    </PipelineResult>
  )
}

function JobContent({
  api,
  pipeline,
  jobKey,
  config,
  jobPipelineId,
  attemptId,
}: {
  api: ApiClient
  pipeline: Pipeline
  jobKey: string
  config: string | null
  jobPipelineId: string | null
  attemptId: string | null
}) {
  const query = usePipelineAttempts(api, pipeline.id)
  const { data, fetchNextPage, hasNextPage, isFetching, isError } = query
  const selected = data?.pages.some(({ data }) =>
    data.some(
      (attempt) =>
        attempt.id === attemptId &&
        attempt.job_key === jobKey &&
        (config === null || attempt.config_fingerprint === config) &&
        (jobPipelineId === null ||
          (attempt.pipeline_id ?? pipeline.id) === jobPipelineId),
    ),
  )
  useEffect(() => {
    if (attemptId && !selected && hasNextPage && !isFetching && !isError)
      void fetchNextPage({ cancelRefetch: false })
  }, [attemptId, selected, hasNextPage, isFetching, isError, fetchNextPage])

  if (isAccessError(query.error))
    return <EmptyState title="Попытки CI недоступны." />
  return (
    <>
      <header className="cp-surface cp-ci-job-heading">
        <Text as="h2" variant="subheader-2">
          {jobKey}
        </Text>
        <p>
          <PipelineRepository api={api} pipeline={pipeline} />
          {pipeline.ref_name && ` · ${pipeline.ref_name}`}
        </p>
        <p>
          История попыток: <AttemptHistory state={pipeline.attempt_history} />
        </p>
      </header>
      {attemptId && !selected && query.isSuccess && !hasNextPage && (
        <EmptyState title="Выбранная попытка недоступна." />
      )}
      <PipelineAttemptList query={query}>
        {({ attempts, hasNextPage }) => {
          const jobs = groupJobs(
            attempts.filter(
              ({ job_key, config_fingerprint }) =>
                job_key === jobKey &&
                (config === null || config === config_fingerprint),
            ),
            pipeline.id,
          ).filter(
            (job) => jobPipelineId === null || job.pipelineId === jobPipelineId,
          )
          if (jobs.length === 0) {
            return (
              <EmptyState
                title={
                  hasNextPage
                    ? 'Среди загруженных попыток совпадений пока нет.'
                    : 'Нет известных попыток для выбранного задания.'
                }
              />
            )
          }
          const incomplete =
            hasNextPage || pipeline.attempt_history !== 'complete'
          return jobs.map((job) => (
            <JobAttempts
              attemptId={attemptId}
              key={job.key}
              job={job}
              isChildPipeline={job.pipelineId !== pipeline.id}
              incomplete={incomplete}
            />
          ))
        }}
      </PipelineAttemptList>
    </>
  )
}

function AttemptTime({ instant }: { instant: string | null }) {
  return instant ? <ActivityTime instant={instant} /> : 'Неизвестно'
}

function JobAttempts({
  job,
  isChildPipeline,
  incomplete,
  attemptId,
}: {
  job: Job
  isChildPipeline: boolean
  incomplete: boolean
  attemptId: string | null
}) {
  const { attempts } = job
  const retries = attempts.filter(({ attempt_no }) => attempt_no > 1)
  const spans = new Map(
    attempts.flatMap((attempt) => {
      const from = Date.parse(attempt.started_at ?? '')
      const to = Date.parse(attempt.finished_at ?? '')
      return Number.isFinite(from) && Number.isFinite(to) && to >= from
        ? [[attempt.id, { from, to }] as const]
        : []
    }),
  )
  const start = Math.min(...[...spans.values()].map(({ from }) => from))
  const end = Math.max(...[...spans.values()].map(({ to }) => to))
  const maxDuration = Math.max(
    1,
    ...attempts.map(({ duration_seconds }) => duration_seconds ?? 0),
  )
  return (
    <Card className="cp-surface cp-ci-panel">
      <Text as="h3" variant="subheader-2">
        Конфигурация
      </Text>
      <PipelineTechnicalValue
        label="Отпечаток конфигурации"
        value={attempts[0].config_fingerprint}
      />
      {isChildPipeline && (
        <PipelineTechnicalValue
          label="ID дочерней сборки"
          value={job.pipelineId}
        />
      )}
      <FactList classicClassName="cp-ci-facts">
        <div>
          <dt>Расход задания</dt>
          <dd>{attemptUsage(attempts, incomplete)}</dd>
        </div>
        <div>
          <dt>Известные повторы</dt>
          <dd>{retries.length}</dd>
        </div>
        <div>
          <dt>Время повторов</dt>
          <dd>{attemptUsage(retries, incomplete)}</dd>
        </div>
      </FactList>
      <EventJournal
        id={'job-' + job.key}
        label="Исходы попыток"
        disclosure="Таблица попыток и интервалов"
        initiallyOpen={attempts.some((a) => a.id === attemptId)}
        entries={attempts.map(attemptEntry)}
      >
        {spans.size > 0 && end > start && (
          <p>
            Дорожки от{' '}
            {<ActivityTime instant={new Date(start).toISOString()} />} до{' '}
            {<ActivityTime instant={new Date(end).toISOString()} />}. Для
            попыток без обеих меток показана только длительность.
          </p>
        )}
        <PipelineTable
          label="Попытки задания"
          columns={[
            'Попытка',
            'Исход',
            'Раннер',
            'Время',
            'Очередь',
            'Подробности',
          ]}
          rows={attempts.map((attempt) => {
            const interval = spans.get(attempt.id)
            return {
              key: attempt.id,
              current: attempt.id === attemptId,
              cells: [
                <SourceLink key="source" url={attempt.source_url}>
                  № {attempt.attempt_no}
                </SourceLink>,
                <div key="outcome">
                  <CIOutcome outcome={attempt.outcome} />
                  {attempt.allow_failure && <div>Разрешённое падение</div>}
                  {attemptFailure(attempt) && (
                    <div>{attemptFailure(attempt)}</div>
                  )}
                </div>,
                attempt.runner_class ?? 'Раннер неизвестен',
                <div key="timing">
                  <AttemptWhen
                    started={attempt.started_at}
                    finished={attempt.finished_at}
                  />
                  {interval && end > start ? (
                    <span className="cp-ci-attempt-track" aria-hidden="true">
                      <i
                        style={{
                          insetInlineStart:
                            String(
                              ((interval.from - start) / (end - start)) * 100,
                            ) + '%',
                          width:
                            String(
                              ((interval.to - interval.from) / (end - start)) *
                                100,
                            ) + '%',
                        }}
                      />
                    </span>
                  ) : (
                    attempt.duration_seconds !== null && (
                      <meter
                        aria-label="Длительность попытки"
                        max={maxDuration}
                        value={attempt.duration_seconds}
                      />
                    )
                  )}
                  <span className="cp-ci-runner">
                    {attempt.duration_seconds === null
                      ? 'Длительность неизвестна'
                      : secondsText(attempt.duration_seconds)}
                  </span>
                </div>,
                attempt.queued_duration_seconds == null
                  ? attempt.start_delay_seconds == null
                    ? 'Очередь неизвестна'
                    : `До старта ${secondsText(attempt.start_delay_seconds)}`
                  : secondsText(attempt.queued_duration_seconds),
                <AttemptDetails key="details" attempt={attempt} />,
              ],
            }
          })}
        />
      </EventJournal>
    </Card>
  )
}

function AttemptDetails({ attempt }: { attempt: Attempt }) {
  return (
    <details className="cp-ci-technical">
      <summary>Сведения</summary>
      <dl>
        <dt>ID попытки</dt>
        <dd>
          <code>{attempt.id}</code>
        </dd>
        <dt>Статус в источнике</dt>
        <dd>{attempt.native_status || 'Неизвестен'}</dd>
        <dt>Начало</dt>
        <dd>
          <AttemptTime instant={attempt.started_at} />
        </dd>
      </dl>
    </details>
  )
}
