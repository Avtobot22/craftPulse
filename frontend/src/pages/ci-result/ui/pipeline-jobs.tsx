import { useVisualMode } from '@/shared/lib/visual-mode'
import { AttemptChart } from './attempt-chart'
import { Card, Text } from '@gravity-ui/uikit'
import { useSearchParams } from 'react-router'
import { SourceLink } from '@/entities/activity'
import { AttemptWhen, CIOutcome, groupJobs } from '@/entities/check-report'
import type { Job } from '@/entities/check-report'
import { JournalRecords, InspectionLink, EmptyState } from '@/shared/ui'
import {
  attemptFailure,
  attemptUsage,
  configParam,
  isAccessError,
  jobPath,
  jobPipelineParam,
  secondsText,
} from '../model/pipeline'
import type { Pipeline } from '../model/pipeline'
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
  const visual = useVisualMode()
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
        Этапы сборки и попытки
      </Text>
      {visual &&
        attempts.length > 0 &&
        !query.isError &&
        (!query.isFetching || query.isFetchedAfterMount) && (
          <AttemptChart
            attempts={attempts}
            pipelineId={pipeline.id}
            partial={partial}
          />
        )}
      <details className="cp-ci-technical">
        <summary>Статистика попыток</summary>
        <AttemptTotals
          pipeline={pipeline}
          usage={pages?.[0]?.usage_seconds}
          {...(pages ? { retryUsage: attemptUsage(retries, partial) } : {})}
        />
      </details>
      <PipelineAttemptList query={query}>
        {({ hasNextPage }) =>
          jobs.length > 0 ? (
            <JournalRecords
              id={'pipeline-jobs-' + pipeline.id}
              label={'Таблица заданий (' + String(jobs.length) + ')'}
              initiallyOpen={
                !attempts.some(
                  (a) =>
                    a.started_at &&
                    a.finished_at &&
                    Date.parse(a.finished_at) >= Date.parse(a.started_at),
                )
              }
            >
              <PipelineJobTable
                pipelineId={pipeline.id}
                jobs={jobs}
                partial={partial}
              />
            </JournalRecords>
          ) : (
            <EmptyState
              title={
                hasNextPage
                  ? 'Среди загруженных попыток пока нет заданий.'
                  : 'Нет данных о заданиях CI.'
              }
            />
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
    search.set('attempt_id', last.id)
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
        <div key="job">
          <InspectionLink
            id={`pipeline-job-${first.id}`}
            to={{
              pathname: jobPath(pipelineId, first.job_key),
              search: search.toString(),
            }}
          >
            {first.job_key}
          </InspectionLink>
          <span className="cp-ci-runner">
            {job.pipelineId === pipelineId
              ? 'Основная сборка'
              : 'Дочерняя сборка'}
          </span>
          <PipelineTechnicalValue
            label="Отпечаток конфигурации"
            value={first.config_fingerprint}
          />
          {job.pipelineId !== pipelineId && (
            <PipelineTechnicalValue
              label="ID дочерней сборки"
              value={job.pipelineId}
            />
          )}
        </div>,
        first.attempt_no === 1 ? (
          <CIOutcome outcome={first.outcome} />
        ) : (
          'Неизвестен'
        ),
        <div key="outcome">
          <CIOutcome outcome={last.outcome} />
          {failure && <div>{failure}</div>}
          {passedAfterFailure && <div>Сбой → успех после повтора</div>}
          {allowedFailure && <div>Разрешённое падение</div>}
        </div>,
        <div key="where">
          <SourceLink url={last.source_url}>
            Попытка № {last.attempt_no}
          </SourceLink>
          <span className="cp-ci-runner">
            {last.runner_class ?? 'Раннер неизвестен'}
          </span>
        </div>,
        <div key="timing">
          <AttemptWhen started={last.started_at} finished={last.finished_at} />
          <span className="cp-ci-runner">
            {last.duration_seconds === null
              ? 'Нет данных'
              : secondsText(last.duration_seconds)}
          </span>
        </div>,
        last.queued_duration_seconds == null
          ? last.start_delay_seconds == null
            ? 'Очередь неизвестна'
            : `До старта ${secondsText(last.start_delay_seconds)}`
          : secondsText(last.queued_duration_seconds),
      ],
    }
  })
  return (
    <PipelineTable
      label="Задания CI"
      columns={[
        'Задание',
        'Первый исход',
        partial ? 'Последний известный исход' : 'Итоговый исход',
        'Последняя попытка',
        'Время',
        'Очередь',
      ]}
      rows={rows}
    />
  )
}
