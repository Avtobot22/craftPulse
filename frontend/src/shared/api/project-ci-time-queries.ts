import { queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import type { OpenCodes } from './read-fields'
import {
  readAccessNotes,
  readMetricValue,
  readNullableNumber,
  readNumber,
} from './read-fields'
import { readArray, readBoolean, readRecord, readString } from './response'

export type ProjectCITime = OpenCodes<components['schemas']['ProjectCITime']>
type Period = operations['getProjectCiTime']['parameters']['query']

function readProjectCITime(value: unknown): ProjectCITime {
  const raw = readRecord(value)
  return {
    attempts: readNumber(raw.attempts),
    measured_attempts: readNumber(raw.measured_attempts),
    job_count: readNumber(raw.job_count),
    incomplete_history: readBoolean(raw.incomplete_history),
    access_limited: readBoolean(raw.access_limited),
    access_notes: readAccessNotes(raw.access_notes),
    ...(raw.diagnostics === undefined
      ? {}
      : {
          diagnostics: readDiagnostics(raw.diagnostics),
        }),
    data: readArray(raw.data, (value) => {
      const row = readRecord(value)
      return {
        area_id: readString(row.area_id),
        source_name: readString(row.source_name),
        job_key: readString(row.job_key),
        attempts: readNumber(row.attempts),
        measured_attempts: readNumber(row.measured_attempts),
        total_seconds: readNullableNumber(row.total_seconds),
        retries: readNumber(row.retries),
        measured_retries: readNumber(row.measured_retries),
        retry_seconds: readNullableNumber(row.retry_seconds),
        example_pipeline_id: readString(row.example_pipeline_id),
        example_config_fingerprint: readString(row.example_config_fingerprint),
      }
    }),
  }
}

export function projectCITime(api: ApiClient, project: string, period: Period) {
  return queryOptions({
    queryKey: ['ci', 'project-time', project, period],
    queryFn: async ({ signal }) =>
      (
        await api.read('/projects/{project_id}/ci-time', readProjectCITime, {
          pathParams: { project_id: project },
          query: period,
          signal,
        })
      ).data,
  })
}

function readDiagnostics(
  value: unknown,
): NonNullable<ProjectCITime['diagnostics']> {
  const raw = readRecord(value)
  return {
    comparable_jobs: readNumber(raw.comparable_jobs),
    flipped_jobs: readNumber(raw.flipped_jobs),
    scheduled_unknown: readNumber(raw.scheduled_unknown),
    timings: readArray(raw.timings, (value) => {
      const row = readRecord(value)
      return {
        metric_id: readString(row.metric_id),
        estimator: readString(row.estimator),
        measure: readMetricValue(row.measure),
        ...(row.example_pipeline_id === undefined
          ? {}
          : {
              example_pipeline_id: readString(row.example_pipeline_id),
            }),
      }
    }),
    retry_flips: readArray(raw.retry_flips, (value) => {
      const row = readRecord(value)
      return {
        pipeline_id: readString(row.pipeline_id),
        failed_id: readString(row.failed_id),
        passed_id: readString(row.passed_id),
        source_name: readString(row.source_name),
        sha: readString(row.sha),
        job_key: readString(row.job_key),
        config: readString(row.config),
        failure_reason: readString(row.failure_reason),
        failed_at: readString(row.failed_at),
        passed_at: readString(row.passed_at),
        before: readNumber(row.before),
        after: readNumber(row.after),
        retry_seconds: readNullableNumber(row.retry_seconds),
      }
    }),
    scheduled: readArray(raw.scheduled, (value) => {
      const row = readRecord(value)
      return {
        area_id: readString(row.area_id),
        example_pipeline_id: readString(row.example_pipeline_id),
        source_name: readString(row.source_name),
        workflow: readString(row.workflow),
        ref: readString(row.ref),
        config: readString(row.config),
        runs: readNumber(row.runs),
        timed: readNumber(row.timed),
        outcomes: Object.fromEntries(
          Object.entries(readRecord(row.outcomes)).map(([key, n]) => [
            key,
            readNumber(n),
          ]),
        ),
        p50: readNullableNumber(row.p50),
        p85: readNullableNumber(row.p85),
        p95: readNullableNumber(row.p95),
      }
    }),
  }
}
