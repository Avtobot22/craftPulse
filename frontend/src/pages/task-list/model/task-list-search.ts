import type { TaskListParams } from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  taskAgeBands,
  taskAgingStageOptions,
} from '@/shared/config'
import { pageSizes } from '@/shared/ui'

const meanings = Object.keys(contractLabels.taskStatus)
export const statusOptions = Object.entries(contractLabels.taskStatus).map(
  ([code, label]) => [code, taskStatusLabel(code, label)] as const,
)

export function taskStatusLabel(code: string, label?: string) {
  return code === 'unknown'
    ? 'Статус не сопоставлен'
    : (label ?? contractLabel(contractLabels.taskStatus, code))
}

export type Sort = NonNullable<TaskListParams['sort']>
const sorts: readonly Sort[] = [
  '-age',
  'age',
  '-updated_at',
  'updated_at',
  'key',
  '-key',
]

export function readTaskListSearch(search: URLSearchParams): TaskListParams & {
  sort: Sort
  limit: (typeof pageSizes)[number]
} {
  const meaning = meanings.find(
    (value): value is keyof typeof contractLabels.taskStatus =>
      value === search.get('status_meaning'),
  )
  const overTarget = search.get('over_target')
  const cursor = search.get('cursor')
  const team = search.get('team_id')
  const project = search.get('project_id')
  const taskType = search.get('task_type')
  const stage = taskAgingStageOptions.find(
    ([value]) => value === search.get('aging_stage'),
  )?.[0]
  const band =
    stage === 'unknown'
      ? undefined
      : taskAgeBands.find(([value]) => value === search.get('age_band'))?.[0]
  const snapshot = search.get('aging_snapshot')
  return {
    ...(team ? { team_id: team } : {}),
    ...(project ? { project_id: project } : {}),
    ...(search.get('untyped') === 'true'
      ? { untyped: true }
      : taskType
        ? { task_type: taskType }
        : {}),
    ...(meaning ? { status_meaning: meaning } : {}),
    ...(stage ? { aging_stage: stage } : {}),
    ...(band ? { age_band: band } : {}),
    ...(snapshot && (stage || band) ? { aging_snapshot: snapshot } : {}),
    ...(overTarget === 'true' || overTarget === 'false'
      ? { over_target: overTarget === 'true' }
      : {}),
    sort: sorts.find((value) => value === search.get('sort')) ?? '-age',
    limit: pageSizes.find((size) => String(size) === search.get('limit')) ?? 25,
    ...(cursor ? { cursor } : {}),
  }
}

export function taskAgingFilterLabel({
  aging_stage,
  age_band,
}: TaskListParams) {
  return [
    taskAgingStageOptions.find(([value]) => value === aging_stage)?.[1],
    taskAgeBands.find(([value]) => value === age_band)?.[1],
  ]
    .filter(Boolean)
    .join(', ')
}

export function readPreviousCursors(state: unknown): string[] {
  if (
    typeof state !== 'object' ||
    state === null ||
    !('taskListCursors' in state)
  )
    return []
  const cursors: unknown = state.taskListCursors
  return Array.isArray(cursors) &&
    cursors.every((cursor) => typeof cursor === 'string')
    ? cursors
    : []
}

export function taskPresetFilters({
  status_meaning,
  over_target,
  sort,
}: ReturnType<typeof readTaskListSearch>) {
  const values = new URLSearchParams({ sort })
  if (status_meaning) values.set('status_meaning', status_meaning)
  if (over_target !== undefined) values.set('over_target', String(over_target))
  return values
}

export function validateTaskPreset(values: URLSearchParams) {
  const canonical = taskPresetFilters(readTaskListSearch(values))
  if (
    canonical.size !== values.size ||
    [...canonical].some(([name, value]) => values.get(name) !== value)
  ) {
    return 'Одно из значений набора больше недоступно.'
  }
  return undefined
}
