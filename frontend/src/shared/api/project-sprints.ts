import { queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import { readNullableNumber, readNumber } from './read-fields'
import {
  readArray,
  readBoolean,
  readNullableString,
  readRecord,
  readString,
} from './response'

const optionalText = (value: unknown) => readNullableString(value ?? null)
const measure = (value: unknown) => readNullableNumber(value ?? null)

function metrics(value: unknown) {
  const row = readRecord(value)
  return {
    estimate: measure(row.planned_estimate),
    estimatedTasks: measure(row.estimated_tasks),
    unit: optionalText(row.estimate_unit),
    planned: measure(row.planned),
    completed: measure(row.completed),
    remaining: measure(row.remaining),
    changed: measure(row.changed_tasks),
    added: measure(row.added_tasks),
    removed: measure(row.removed_tasks),
    adds: measure(row.add_operations),
    removals: measure(row.remove_operations),
    extra: measure(row.added_completed),
    ratio: measure(row.completion_ratio),
    remainingRatio: measure(row.remaining_ratio),
  }
}

function taskRef(value: unknown) {
  const row = readRecord(value)
  return {
    id: readString(row.task_id),
    key: readString(row.key),
    title: readString(row.title),
  }
}

function sprint(value: unknown) {
  const row = readRecord(value)
  return {
    id: readString(row.id),
    board: readString(row.board_id),
    instance: optionalText(row.source_instance_id),
    native: readString(row.native_id),
    name: readString(row.name),
    team: optionalText(row.team_id),
    teamName: optionalText(row.team_name),
    goal: optionalText(row.goal),
    state: readString(row.state),
    timezone: optionalText(row.timezone),
    start: optionalText(row.start_at),
    end: optionalText(row.planned_end_at),
    closed: optionalText(row.closed_at),
    result: optionalText(row.result_at),
    resultKind: readString(row.result_kind),
    provider: optionalText(row.source_provider),
    snapshot: optionalText(row.snapshot_at),
    source: readString(row.provenance),
    receipt: optionalText(row.receipt_id),
    coverage: readString(row.coverage),
    reason: optionalText(row.coverage_reason),
    metrics: metrics(row.metrics),
    due: row.due_metrics ? metrics(row.due_metrics) : null,
    tasks: readArray(row.tasks, (value) => {
      const t = readRecord(value)
      return {
        ...taskRef(t),
        relation: readString(t.relation),
        epic: t.epic ? taskRef(t.epic) : null,
        planned: readBoolean(t.planned),
        added: readBoolean(t.added),
        removed: readBoolean(t.removed),
        inScope: readBoolean(t.in_scope),
        outcome: readString(t.outcome),
        estimate: measure(t.estimate_at_start),
      }
    }),
    events: readArray(row.events, (value) => {
      const e = readRecord(value)
      return {
        id: readString(e.id),
        task: readString(e.task_id),
        at: readString(e.at),
        kind: readString(e.kind),
        status: optionalText(e.status),
        estimate: measure(e.estimate),
        receipt: optionalText(e.receipt_id),
      }
    }),
    points: readArray(row.points, (value) => {
      const p = readRecord(value)
      return {
        at: readString(p.at),
        scope: readNumber(p.scope),
        done: readNumber(p.done),
        plannedDone: readNumber(p.planned_done),
      }
    }),
  }
}
function report(value: unknown) {
  const row = readRecord(value)
  const project = readRecord(row.project)
  return {
    data: readArray(row.data, sprint),
    limited: readBoolean(row.access_limited),
    project: {
      ...metrics(project),
      coverage: readString(project.coverage),
      reason: optionalText(project.coverage_reason),
    },
    cursor: optionalText(row.next_cursor),
  }
}
export type SprintRow = ReturnType<typeof sprint>
export type SprintMetrics = ReturnType<typeof metrics>
export function projectSprints(
  api: ApiClient,
  project: string,
  filters: Record<string, string>,
  enabled = true,
) {
  return queryOptions({
    queryKey: ['tasks', 'project-sprints', project, filters],
    enabled,
    gcTime: 0,
    refetchOnMount: 'always' as const,
    queryFn: async ({ signal }) => {
      const load = async (cursor?: string) =>
        (
          await api.read('/projects/{project_id}/sprints', report, {
            pathParams: { project_id: project },
            query: { ...filters, cursor },
            signal,
          })
        ).data
      const first = await load()
      const seen = new Set<string>()
      for (let cursor = first.cursor; cursor;) {
        if (seen.has(cursor)) throw new Error('Повтор курсора списка спринтов')
        seen.add(cursor)
        const page = await load(cursor)
        first.data.push(...page.data)
        first.limited ||= page.limited
        cursor = page.cursor
      }
      return first
    },
  })
}
