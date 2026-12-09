import { generatePath } from 'react-router'
import type { Attempt } from '@/entities/check-report'
import { ApiError } from '@/shared/api'
import type {
  components,
  OpenCodes,
  TestExecutionListParams,
} from '@/shared/api'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'

type Schema = components['schemas']
export type Pipeline = OpenCodes<Schema['Pipeline']>
export type Usage = OpenCodes<Schema['MetricValue']>
export const configParam = 'config_fingerprint'
export const jobPipelineParam = 'job_pipeline_id'
export const testOutcomeParam = 'test_outcome'

export const testOutcomeLabels = {
  passed: 'Прошли',
  failed: 'Упали',
  error: 'Ошибки',
  skipped: 'Пропущены',
} satisfies Record<NonNullable<TestExecutionListParams['outcome']>, string>

export function testOutcome(value: string | null) {
  switch (value) {
    case 'passed':
    case 'failed':
    case 'error':
    case 'skipped':
      return value
    case null:
    default:
      return undefined
  }
}

export function pipelinePath(pipelineId: string) {
  return generatePath(routePaths.pipeline, {
    pipelineId,
  })
}

export function jobPath(pipelineId: string, jobKey: string) {
  return generatePath(routePaths.pipelineJob, {
    pipelineId,
    jobKey,
  })
}

export function isAccessError(error: Error | null) {
  return (
    error instanceof ApiError &&
    (error.kind === 'not-found' ||
      error.kind === 'forbidden' ||
      error.kind === 'auth-required')
  )
}

export function attemptUsage(
  attempts: readonly Attempt[],
  incomplete: boolean,
) {
  const known = attempts.flatMap(({ duration_seconds }) =>
    duration_seconds === null ? [] : [duration_seconds],
  )
  if (known.length === 0 && (incomplete || attempts.length > 0))
    return 'Нет данных'
  const seconds = known.reduce((sum, value) => sum + value, 0)
  return secondsText(seconds, incomplete || known.length < attempts.length)
}

export function attemptFailure(attempt: Attempt) {
  if (attempt.failure_kind)
    return contractLabel(contractLabels.failureKind, attempt.failure_kind)
  return attempt.outcome === 'failed' ? 'Причина неизвестна' : undefined
}

export function pipelineDuration(pipeline: Pipeline) {
  if (!pipeline.started_at || !pipeline.finished_at) return undefined
  const elapsed =
    (Date.parse(pipeline.finished_at) - Date.parse(pipeline.started_at)) / 1000
  return Number.isFinite(elapsed) && elapsed >= 0
    ? secondsText(Math.round(elapsed))
    : undefined
}

export function secondsText(seconds: number, lowerBound = false) {
  return `${lowerBound ? 'Не менее ' : ''}${String(seconds)} с`
}
