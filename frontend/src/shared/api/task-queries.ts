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
  InvalidResponse,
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
export type TaskEpic = OpenCodes<NonNullable<Schema['TaskDetail']['epic']>>

function readTaskStatus(value: unknown): OpenCodes<Schema['TaskStatus']> {
  const status = readRecord(value)
  return {
    native_id: readString(status.native_id),
    name: readString(status.name),
    meaning: readString(status.meaning),
  }
}

function readTaskSummary(
  raw: Record<string, unknown>,
): OpenCodes<Schema['TaskSummary']> {
  const assignee = raw.assignee == null ? undefined : readRecord(raw.assignee)
  return {
    id: readString(raw.id),
    key: readNullableString(raw.key),
    title: readNullableString(raw.title),
    ...(assignee === undefined
      ? {}
      : {
          assignee: {
            account_id: readString(assignee.account_id),
            display_name: readNullableString(assignee.display_name),
          },
        }),
    project_id: readNullableString(raw.project_id),
    status: readTaskStatus(raw.status),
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

function readDebtCount(value: unknown) {
  const n = readNumber(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new InvalidResponse()
  return n
}
function readTaskDeliveryPaths(value: unknown): TaskDeliveryPaths {
  const raw = readRecord(value)
  return {
    from: readString(raw.from),
    as_of: readString(raw.as_of),
    ...(raw.debt_history === undefined
      ? {}
      : {
          debt_history: readArray(raw.debt_history, (v) => {
            const p = readRecord(v)
            const merged = readString(p.merged_at)
            if (!Number.isFinite(Date.parse(merged)))
              throw new InvalidResponse()
            return {
              merge_request_id: readString(p.merge_request_id),
              head_sha: readString(p.head_sha),
              merged_at: merged,
              tasks: readArray(p.tasks, readObjectRef),
              introduced: readDebtCount(p.introduced),
              resolved: readDebtCount(p.resolved),
            }
          }),
        }),
    ...(raw.debt_unavailable === undefined
      ? {}
      : { debt_unavailable: readDebtCount(raw.debt_unavailable) }),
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

function readTaskEpic(value: unknown): TaskEpic {
  const raw = readRecord(value)
  const flow = raw.flow === undefined ? undefined : readRecord(raw.flow)
  return {
    kind: readString(raw.kind),
    as_of: readString(raw.as_of),
    access_limited: readBoolean(raw.access_limited),
    members: readArray(raw.members, (value) => {
      const row = readRecord(value)
      return {
        task: readObjectRef(row.task),
        status: readTaskStatus(row.status),
        relation: readString(row.relation),
        ...(row.parent_task_id === undefined
          ? {}
          : { parent_task_id: readString(row.parent_task_id) }),
        ...(row.merge_requests === undefined
          ? {}
          : {
              merge_requests: readArray(row.merge_requests, (value) => {
                const request = readRecord(value)
                return {
                  object: readObjectRef(request.object),
                  head_sha: readString(request.head_sha),
                }
              }),
            }),
      }
    }),
    ...(flow && {
      flow: {
        from: readString(flow.from),
        to: readString(flow.to),
        partial: readBoolean(flow.partial),
        periods: readArray(flow.periods, readEpicPeriod),
        weeks: readArray(flow.weeks, readEpicPeriod),
      },
    }),
  }
}

function readEpicPeriod(
  value: unknown,
): NonNullable<TaskEpic['flow']>['periods'][number] {
  const period = readRecord(value)
  const rate = readRecord(period.reopen_rate)
  return {
    from: readString(period.from),
    to: readString(period.to),
    created: readNumber(period.created),
    added: readNumber(period.added),
    removed: readNumber(period.removed),
    closed: readNumber(period.closed),
    reopened: readNumber(period.reopened),
    scope: readNullableNumber(period.scope),
    done: readNullableNumber(period.done),
    progress: readNullableNumber(period.progress),
    partial: readBoolean(period.partial),
    reopen_rate: {
      follow_up_days: readNumber(rate.follow_up_days),
      numerator: readNumber(rate.numerator),
      denominator: readNumber(rate.denominator),
      immature: readNumber(rate.immature),
      incomplete: readNumber(rate.incomplete),
      value: readNullableNumber(rate.value),
      partial: readBoolean(rate.partial),
    },
    ...(period.snapshot_members === undefined
      ? {}
      : {
          snapshot_members: readArray(period.snapshot_members, (value) => {
            const member = readRecord(value)
            return {
              task: readObjectRef(member.task),
              done: readBoolean(member.done),
              ...(member.terminal_without_delivery === true
                ? { terminal_without_delivery: true as const }
                : {}),
            }
          }),
        }),
    events: readArray(period.events, (value) => {
      const event = readRecord(value)
      return {
        task: readObjectRef(event.task),
        at: readString(event.at),
        kind: readString(event.kind),
        ...(event.event_id === undefined
          ? {}
          : { event_id: readString(event.event_id) }),
      }
    }),
  }
}

function readDescriptionNode(
  value: unknown,
): OpenCodes<Schema['TaskDescriptionNode']> {
  const node = readRecord(value)
  return {
    kind: readString(node.kind),
    depth: readNumber(node.depth),
    ...(node.level === undefined ? {} : { level: readNumber(node.level) }),
    ...(node.start === undefined ? {} : { start: readNumber(node.start) }),
    ...(node.checked === undefined
      ? {}
      : { checked: readBoolean(node.checked) }),
    ...(node.text === undefined ? {} : { text: readString(node.text) }),
    ...(node.href === undefined ? {} : { href: readString(node.href) }),
  }
}

function readTrackerFields(value: unknown): Schema['TaskTrackerFields'] {
  const fields = readRecord(value)
  return {
    ...(fields.reporter === undefined
      ? {}
      : { reporter: readString(fields.reporter) }),
    ...(fields.priority === undefined
      ? {}
      : { priority: readString(fields.priority) }),
    ...(fields.start_date === undefined
      ? {}
      : { start_date: readString(fields.start_date) }),
    ...(fields.due_date === undefined
      ? {}
      : { due_date: readString(fields.due_date) }),
    ...(fields.components === undefined
      ? {}
      : { components: readArray(fields.components, readString) }),
    ...(fields.labels === undefined
      ? {}
      : { labels: readArray(fields.labels, readString) }),
  }
}

function readTaskDetail(value: unknown): OpenCodes<Schema['TaskDetail']> {
  const raw = readRecord(value)
  const target = raw.target === null ? null : readRecord(raw.target)
  return {
    ...readTaskSummary(raw),
    ...(raw.production_delivery === undefined
      ? {}
      : {
          production_delivery: readTaskProductionDelivery(
            raw.production_delivery,
          ),
        }),
    ...(raw.requirement_runs == null
      ? {}
      : {
          requirement_runs: readArray(raw.requirement_runs, (value) => {
            const row = readRecord(value)
            return {
              id: readString(row.id),
              sha: readString(row.sha),
              ref: readString(row.ref),
              started_at: readNullableString(row.started_at),
            }
          }),
        }),
    ...(raw.import_receipt_id === undefined
      ? {}
      : { import_receipt_id: readString(raw.import_receipt_id) }),
    ...(raw.description_document === undefined
      ? {}
      : {
          description_document: readArray(
            raw.description_document,
            readDescriptionNode,
          ),
        }),
    ...(raw.tracker_fields === undefined
      ? {}
      : { tracker_fields: readTrackerFields(raw.tracker_fields) }),
    ...(raw.description === undefined
      ? {}
      : { description: readString(raw.description) }),
    ...(raw.epic === undefined ? {} : { epic: readTaskEpic(raw.epic) }),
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

function readTaskProductionDelivery(
  value: unknown,
): OpenCodes<Schema['TaskProductionDelivery']> {
  const raw = readRecord(value)
  const release =
    raw.release === undefined ? undefined : readRecord(raw.release)
  return {
    state: readString(raw.state),
    from: readString(raw.from),
    to: readString(raw.to),
    ...(release && {
      release: {
        merge_request_id: readString(release.merge_request_id),
        sha: readString(release.sha),
        environment: readString(release.environment),
        occurred_at: readString(release.occurred_at),
        source_url: readString(release.source_url),
        ...(release.rolled_back === undefined
          ? {}
          : { rolled_back: readBoolean(release.rolled_back) }),
        ...(release.confirmed_incidents === undefined
          ? {}
          : {
              confirmed_incidents: readArray(
                release.confirmed_incidents,
                (item) => {
                  const i = readRecord(item)
                  return {
                    title: readString(i.title),
                    source_url: readString(i.source_url),
                    occurred_at: readString(i.occurred_at),
                    ...(i.recovered_at === undefined
                      ? {}
                      : { recovered_at: readString(i.recovered_at) }),
                  }
                },
              ),
            }),
      },
    }),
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
