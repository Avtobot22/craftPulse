import { Card, Text } from '@gravity-ui/uikit'
import { useEffect, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import type { ApiClient } from '@/shared/api'
import { contractLabel, contractLabels } from '@/shared/config'
import { InspectionBack } from '@/shared/ui'
import {
  attemptFailure,
  attemptUsage,
  configParam,
  groupJobs,
  jobPipelineParam,
  pipelinePath,
  secondsText,
} from '../model/pipeline'
import type { Job, Pipeline } from '../model/pipeline'
import { usePipelineAttempts } from '../model/use-pipeline-attempts'
import { PipelineAttemptList } from './pipeline-attempt-list'
import { AttemptHistory } from './pipeline-overview'
import { PipelineResult } from './pipeline-result'
import { PipelineTable } from './pipeline-table'
import { PipelineTechnicalValue } from './pipeline-technical-value'

export function PipelineJobPage({ api }: { api: ApiClient }) {
  const { pipelineId = '', jobKey = '' } = useParams()
  const [params] = useSearchParams()
  const config = params.get(configParam)
  const jobPipelineId = params.get(jobPipelineParam)
  const attemptId = params.get('attempt_id')
  const returnParams = new URLSearchParams(params)
  returnParams.delete(configParam)
  returnParams.delete(jobPipelineParam)
  returnParams.delete('attempt_id')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [pipelineId, jobKey, config, jobPipelineId])

  return (
    <PipelineResult
      api={api}
      pipelineId={pipelineId}
      title="Попытки задания CI"
      titleRef={heading}
      navigation={
        <InspectionBack
          label="Назад к pipeline"
          fallbackTo={{
            pathname: pipelinePath(pipelineId),
            search: returnParams.toString(),
          }}
        />
      }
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
  return (
    <>
      <header className="cp-surface cp-ci-job-heading">
        <Text as="h2" variant="subheader-2">
          {jobKey}
        </Text>
        <p>
          История попыток: <AttemptHistory state={pipeline.attempt_history} />
        </p>
      </header>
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
              <p>
                {hasNextPage
                  ? 'Среди загруженных попыток совпадений пока нет.'
                  : 'Нет известных попыток для выбранного задания.'}
              </p>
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
          label="ID дочернего pipeline"
          value={job.pipelineId}
        />
      )}
      <dl className="cp-ci-facts">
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
      </dl>
      <PipelineTable
        label="Попытки задания"
        columns={[
          'Попытка',
          'Исход',
          'Разрешено падение',
          'Причина падения',
          'Класс раннера',
          'Начало',
          'Завершение',
          'Исполнение',
          'Очередь',
        ]}
        rows={attempts.map((attempt) => ({
          key: attempt.id,
          cells: [
            <SourceLink key="source" url={attempt.source_url}>
              № {attempt.attempt_no}
              {attempt.id === attemptId && ' · попытка из карточки MR'}
            </SourceLink>,
            <>
              {contractLabel(contractLabels.ciOutcome, attempt.outcome)}
              {attempt.native_status && <div>{attempt.native_status}</div>}
            </>,
            attempt.allow_failure ? 'Да' : 'Нет',
            attemptFailure(attempt) ?? 'Не указана',
            attempt.runner_class ?? 'Неизвестен',
            <AttemptTime key="start" instant={attempt.started_at} />,
            <AttemptTime key="finish" instant={attempt.finished_at} />,
            attempt.duration_seconds === null
              ? 'Неизвестно'
              : secondsText(attempt.duration_seconds),
            attempt.queued_duration_seconds == null
              ? 'Очередь неизвестна'
              : secondsText(attempt.queued_duration_seconds),
          ],
        }))}
      />
    </Card>
  )
}
