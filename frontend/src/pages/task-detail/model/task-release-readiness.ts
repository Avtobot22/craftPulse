import { queryOptions } from '@tanstack/react-query'
import type { ApiClient, components } from '@/shared/api'
import {
  readArray,
  readBoolean,
  readNullableString,
  readRecord,
  readString,
} from '@/shared/api'

type Schema = components['schemas']
export type DemoVersion = Pick<
  Schema['TaskReadinessDeployment'],
  'service_id' | 'environment' | 'revision'
>

const path = '/projects/{project_id}/tasks/{task_id}/release-readiness'

function readVersion(raw: Record<string, unknown>): DemoVersion {
  return {
    service_id: readString(raw.service_id),
    environment: readString(raw.environment),
    revision: readString(raw.revision),
  }
}

function readDeployment(value: unknown): Schema['TaskReadinessDeployment'] {
  const raw = readRecord(value)
  return {
    ...readVersion(raw),
    merge_request_id: readString(raw.merge_request_id),
    source_url: readString(raw.source_url),
    occurred_at: readString(raw.occurred_at),
  }
}

export function readDemoFeedback(value: unknown): Schema['TaskDemoFeedback'] {
  const raw = readRecord(value)
  return {
    ...readVersion(raw),
    id: readString(raw.id),
    author_id: readString(raw.author_id),
    ...(raw.author_name === undefined
      ? {}
      : { author_name: readString(raw.author_name) }),
    created_at: readString(raw.created_at),
    body: readString(raw.body),
  }
}

function readReleaseReadiness(value: unknown): Schema['TaskReleaseReadiness'] {
  const raw = readRecord(value)
  return {
    demo_versions: readArray(raw.demo_versions, readDeployment),
    ...(raw.demo === undefined ? {} : { demo: readDeployment(raw.demo) }),
    ...(raw.production === undefined
      ? {}
      : { production: readDeployment(raw.production) }),
    tests: readArray(raw.tests, (value) => {
      const test = readRecord(value)
      return {
        id: readString(test.id),
        ref: readString(test.ref),
        sha: readString(test.sha),
        started_at: readNullableString(test.started_at),
      }
    }),
    feedback: readArray(raw.feedback, readDemoFeedback),
    feedback_has_more: readBoolean(raw.feedback_has_more),
    can_submit_feedback: readBoolean(raw.can_submit_feedback),
  }
}

export function releaseReadinessKey(project: string, task: string) {
  return ['tasks', 'release-readiness', project, task] as const
}

export function taskReleaseReadiness(
  api: ApiClient,
  project: string,
  task: string,
  demo: DemoVersion | undefined,
) {
  return queryOptions({
    queryKey: [...releaseReadinessKey(project, task), demo ?? null],
    queryFn: async ({ signal }) =>
      (
        await api.read(path, readReleaseReadiness, {
          pathParams: { project_id: project, task_id: task },
          ...(demo && { query: demo }),
          signal,
        })
      ).data,
  })
}
