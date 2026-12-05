import { Card, Text } from '@gravity-ui/uikit'
import { useSearchParams } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { contractLabel, contractLabels } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'
import {
  attemptFailure,
  attemptUsage,
  configParam,
  groupJobs,
  isAccessError,
  jobPath,
  jobPipelineParam,
  secondsText,
} from '../model/pipeline'
import type { Job, Pipeline } from '../model/pipeline'
import type { usePipelineAttempts } from '../model/use-pipeline-attempts'
import { PipelineAttemptList } from './pipeline-attempt-list'
import { AttemptTotals } from './pipeline-overview'
import { PipelineTable } from './pipeline-table'
import { PipelineTechnicalValue } from './pipeline-technical-value'

export function PipelineJobs({
  pipeline,
  query,
}: {
  pipeline: Pipeline
  query: ReturnType<typeof usePipelineAttempts>
}) {
  const pages = isAccessError(query.error) ? undefined : query.data?.pages
  const jobs = groupJobs(pages?.flatMap(({ data }) => data) ?? [], pipeline.id)
  const attempts = jobs.flatMap((job) => job.attempts)
  const retries = attempts.filter(({ attempt_no }) => attempt_no > 1)
  const partial =
    query.hasNextPage ||
    pipeline.attempt_history !== 'complete' ||
    attempts.length < pipeline.attempts_total

  return (
    <Card className="cp-surface cp-ci-panel">
      <Text as="h2" variant="subheader-2">
        Задания и повторы
      </Text>
      <AttemptTotals
        pipeline={pipeline}
        usage={pages?.[0]?.usage_seconds}
        {...(pages ? { retryUsage: attemptUsage(retries, partial) } : {})}
      />
      <PipelineAttemptList query={query}>
        {({ hasNextPage }) =>
          jobs.length > 0 ? (
            <PipelineJobTable
              pipelineId={pipeline.id}
              jobs={jobs}
              partial={partial}
            />
          ) : (
            <p>
              {hasNextPage
                ? 'Среди загруженных попыток пока нет заданий.'
                : 'Нет данных о заданиях CI.'}
            </p>
          )
        }
      </PipelineAttemptList>
    </Card>
  )
}

function PipelineJobTable({
  pipelineId,
  jobs,
  partial,
}: {
  pipelineId: string
  jobs: Job[]
  partial: boolean
}) {
  const [params] = useSearchParams()
  const rows = jobs.map((job) => {
    const first = job.attempts[0]
    const last = job.attempts.at(-1) ?? first
    const search = new URLSearchParams(params)
    search.set(configParam, first.config_fingerprint)
    search.set(jobPipelineParam, job.pipelineId)
    const firstFailure = job.attempts.find(
      ({ outcome }) => outcome === 'failed',
    )
    const passedAfterFailure =
      firstFailure &&
      job.attempts.some(
        ({ outcome, attempt_no }) =>
          outcome === 'success' && attempt_no > firstFailure.attempt_no,
      )
    const allowedFailure = last.outcome === 'failed' && last.allow_failure
    const failure = attemptFailure(last)
    return {
      key: job.key,
      cells: [
        <InspectionLink
          key="job"
          id={`pipeline-job-${first.id}`}
          to={{
            pathname: jobPath(pipelineId, first.job_key),
            search: search.toString(),
          }}
        >
          {first.job_key}
        </InspectionLink>,
        <PipelineTechnicalValue
          key="config"
          label="Отпечаток конфигурации"
          value={first.config_fingerprint}
        />,
        first.attempt_no === 1
          ? contractLabel(contractLabels.ciOutcome, first.outcome)
          : 'Неизвестен',
        <div key="outcome">
          {contractLabel(contractLabels.ciOutcome, last.outcome)}
          {failure && <div>{failure}</div>}
        </div>,
        <div key="duration">
          {last.duration_seconds === null
            ? 'Нет данных'
            : secondsText(last.duration_seconds)}
          <div>
            <SourceLink url={last.source_url}>
              Попытка № {last.attempt_no}
            </SourceLink>
          </div>
          {last.runner_class && (
            <span className="cp-ci-runner">{last.runner_class}</span>
          )}
        </div>,
        last.queued_duration_seconds == null
          ? 'Очередь неизвестна'
          : secondsText(last.queued_duration_seconds),
        <>
          {passedAfterFailure && <div>Сбой → успех после повтора</div>}
          {allowedFailure && <div>Разрешённое падение</div>}
          {!passedAfterFailure && !allowedFailure && 'Нет'}
        </>,
        job.pipelineId === pipelineId ? (
          'Текущий pipeline'
        ) : (
          <>
            <div>Дочерний pipeline</div>
            <PipelineTechnicalValue
              label="ID дочернего pipeline"
              value={job.pipelineId}
            />
          </>
        ),
      ],
    }
  })
  return (
    <PipelineTable
      label="Задания CI"
      columns={[
        'Задание',
        'Конфигурация',
        'Первый исход',
        partial ? 'Последний известный исход' : 'Итоговый исход',
        'Исполнение последней попытки',
        'Очередь последней попытки',
        'Оговорки',
        'Pipeline',
      ]}
      rows={rows}
    />
  )
}
