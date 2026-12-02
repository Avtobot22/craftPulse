import { queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import type { OpenCodes } from './read-fields'
import { readAccessNotes, readNullableNumber, readNumber } from './read-fields'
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
