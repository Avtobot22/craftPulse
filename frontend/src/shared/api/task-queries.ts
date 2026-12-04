import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import type { OpenCodes } from './read-fields'
import {
  readLink,
  readNullableNumber,
  readNumber,
  readObjectRef,
  readScopedPage,
} from './read-fields'
import {
  readArray,
  readBoolean,
  readNullableString,
  readRecord,
  readString,
} from './response'

type Schema = components['schemas']
export type TaskListParams = NonNullable<
  operations['listTasks']['parameters']['query']
>
export type TaskWorkAging = OpenCodes<Schema['TaskWorkAging']>
export type TaskDeliveryPaths = OpenCodes<Schema['TaskDeliveryPaths']>

function readTaskSummary(
  raw: Record<string, unknown>,
): OpenCodes<Schema['TaskSummary']> {
  const status = readRecord(raw.status)
  return {
    id: readString(raw.id),
    key: readNullableString(raw.key),
    title: readNullableString(raw.title),
    project_id: readNullableString(raw.project_id),
    status: {
      native_id: readString(status.native_id),
      name: readString(status.name),
      meaning: readString(status.meaning),
    },
    task_type: readNullableString(raw.task_type),
    size_label: readNullableString(raw.size_label),
    team_id: readNullableString(raw.team_id),
    age_seconds: readNullableNumber(raw.age_seconds),
    over_target: raw.over_target === null ? null : readBoolean(raw.over_target),
    ...(raw.target_configured === undefined
      ? {}
      : { target_configured: readBoolean(raw.target_configured) }),
    updated_at: readNullableString(raw.updated_at),
    source_url: readNullableString(raw.source_url),
    ...(raw.source_provider === undefined
      ? {}
      : { source_provider: readString(raw.source_provider) }),
  }
}

function readWorkMix(
  value: unknown,
): NonNullable<Schema['TaskPage']['work_mix']> {
  const raw = readRecord(value)
  return {
    as_of: readString(raw.as_of),
    total: readNumber(raw.total),
    in_progress: readNumber(raw.in_progress),
    assessed_targets: readNumber(raw.assessed_targets),
    over_target: readNumber(raw.over_target),
    types: readArray(raw.types, (value) => {
      const type = readRecord(value)
      return {
        task_type: readNullableString(type.task_type),
        count: readNumber(type.count),
      }
    }),
  }
}

function readTaskWorkAging(value: unknown): TaskWorkAging {
  const raw = readRecord(value)
  return {
    as_of: readString(raw.as_of),
    snapshot: readString(raw.snapshot),
    in_progress: readNumber(raw.in_progress),
    incomplete_collection: readBoolean(raw.incomplete_collection),
    cells: readArray(raw.cells, (value) => {
      const cell = readRecord(value)
      return {
        stage: readString(cell.stage),
        band: readString(cell.band),
        count: readNumber(cell.count),
      }
    }),
    unmapped_statuses: readArray(raw.unmapped_statuses, (value) => {
      const status = readRecord(value)
      return { name: readString(status.name), count: readNumber(status.count) }
    }),
  }
}

function readTaskDeliveryPaths(value: unknown): TaskDeliveryPaths {
  const raw = readRecord(value)
  return {
    from: readString(raw.from),
    as_of: readString(raw.as_of),
    sample_limit: readNumber(raw.sample_limit),
    scan_limited: readBoolean(raw.scan_limited),
    access_limited: readBoolean(raw.access_limited),
    rows: readArray(raw.rows, (value) => {
      const row = readRecord(value)
      const mr = row.mr === undefined ? undefined : readRecord(row.mr)
      const pipeline =
        row.pipeline === undefined ? undefined : readRecord(row.pipeline)
      return {
        task: readObjectRef(row.task),
        provider: readString(row.provider),
        mr_state: readString(row.mr_state),
        ci_state: readString(row.ci_state),
        ...(mr && {
          mr: {
            object: readObjectRef(mr.object),
            head_sha: readNullableString(mr.head_sha),
          },
        }),
        ...(pipeline && {
          pipeline: {
            object: readObjectRef(pipeline.object),
            outcome: readString(pipeline.outcome),
          },
        }),
      }
    }),
  }
}

function readTaskPage(value: unknown): OpenCodes<Schema['TaskPage']> {
  const raw = readRecord(value)
  return {
    ...readScopedPage(raw),
    ...(raw.work_mix === undefined
      ? {}
      : { work_mix: readWorkMix(raw.work_mix) }),
    ...(raw.work_aging === undefined
      ? {}
      : { work_aging: readTaskWorkAging(raw.work_aging) }),
    ...(raw.delivery_paths === undefined
      ? {}
      : { delivery_paths: readTaskDeliveryPaths(raw.delivery_paths) }),
    ...(raw.empty_reason === undefined
      ? {}
      : { empty_reason: readString(raw.empty_reason) }),
    data: readArray(raw.data, (item) => readTaskSummary(readRecord(item))),
  }
}

function readTaskDetail(value: unknown): OpenCodes<Schema['TaskDetail']> {
  const raw = readRecord(value)
  const target = raw.target === null ? null : readRecord(raw.target)
  return {
    ...readTaskSummary(raw),
    ...(raw.import_receipt_id === undefined
      ? {}
      : { import_receipt_id: readString(raw.import_receipt_id) }),
    ...(raw.description === undefined
      ? {}
      : { description: readString(raw.description) }),
    ...(raw.related_tasks === undefined
      ? {}
      : {
          related_tasks: readArray(raw.related_tasks, (value) => {
            const item = readRecord(value)
            return {
              kind: readString(item.kind),
              label: readString(item.label),
              to: readObjectRef(item.to),
            }
          }),
        }),
    target: target && {
      duration_seconds: readNumber(target.duration_seconds),
      version_no: readNumber(target.version_no),
    },
    blocked_intervals: readArray(raw.blocked_intervals, (value) => {
      const item = readRecord(value)
      return { from: readString(item.from), to: readNullableString(item.to) }
    }),
    observations: readArray(raw.observations, (value) => {
      const item = readRecord(value)
      return {
        kind: readString(item.kind),
        since: readNullableString(item.since),
        basis: readArray(item.basis, readObjectRef),
        action: readString(item.action),
        ...(item.question === undefined
          ? {}
          : { question: readString(item.question) }),
      }
    }),
    links: readArray(raw.links, readLink),
    redactions: readArray(raw.redactions, readString),
  }
}

export function listTasks(api: ApiClient, params: TaskListParams = {}) {
  return queryOptions({
    queryKey: ['tasks', 'list', params],
    queryFn: async ({ signal }) =>
      (await api.read('/tasks', readTaskPage, { query: params, signal })).data,
  })
}

export function projectEpics(api: ApiClient, project: string) {
  return infiniteQueryOptions({
    queryKey: ['tasks', 'project-epics', project],
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }) =>
      (
        await api.read('/tasks', readTaskPage, {
          query: {
            project_id: project,
            epics_only: true,
            limit: 25,
            sort: '-updated_at',
            ...(pageParam && { cursor: pageParam }),
          },
          signal,
        })
      ).data,
    getNextPageParam: ({ next_cursor }, _pages, _cursor, cursors) =>
      next_cursor && !cursors.includes(next_cursor) ? next_cursor : undefined,
  })
}

export function getTask(
  api: ApiClient,
  taskId: operations['getTask']['parameters']['path']['task_id'],
) {
  return queryOptions({
    queryKey: ['tasks', 'detail', taskId],
    queryFn: async ({ signal }) =>
      (
        await api.read('/tasks/{task_id}', readTaskDetail, {
          pathParams: { task_id: taskId },
          signal,
        })
      ).data,
  })
}
