import { queryOptions } from '@tanstack/react-query'
import {
  ApiError,
  InvalidResponse,
  readArray,
  readBoolean,
  readEnum,
  readNullableString,
  readNumber,
  readRecord,
  readString,
} from '@/shared/api'
import type { ApiClient, components } from '@/shared/api'

export type PlanInput = components['schemas']['ProjectPlanInput']
export type DecisionInput =
  components['schemas']['ProjectPlanningDecisionInput']
export type PlanningMode = 'plans' | 'decisions'
export const optionKeys = ['goal_first', 'unblock_first'] as const
const decisionStates = ['draft', 'open', 'decided'] as const
const optionalText = (value: unknown) => readNullableString(value ?? null)

function readOptionKey(value: unknown) {
  const key = readEnum(value, optionKeys)
  if (key === 'unknown') throw new InvalidResponse()
  return key
}

function readTask(value: unknown) {
  const row = readRecord(value)
  return {
    id: readString(row.id),
    key: readString(row.key),
    title: readString(row.title),
    priority: optionalText(row.priority),
    prioritySource: optionalText(row.priority_source),
  }
}

function readSprint(value: unknown) {
  const row = readRecord(value)
  return {
    id: readString(row.id),
    name: readString(row.name),
    goal: optionalText(row.goal),
  }
}

function readOwner(value: unknown) {
  const row = readRecord(value)
  return { id: readString(row.id), name: readString(row.name) }
}

export function readComparison(value: unknown) {
  const row = readRecord(value)
  return {
    goal: optionalText(row.goal),
    slots: readNumber(row.slots),
    sprint: row.sprint ? readSprint(row.sprint) : null,
    unavailable: readArray(row.unavailable ?? [], readTask),
    dependencies: readArray(row.dependencies, (value) => {
      const row = readRecord(value)
      return {
        task: readTask(row.task),
        prerequisite: readTask(row.prerequisite),
        satisfied: readBoolean(row.satisfied),
        source: readString(row.source),
      }
    }),
    options: readArray(row.options, (value) => {
      const row = readRecord(value)
      return {
        key: readOptionKey(row.key),
        tasks: readArray(row.tasks, readTask),
        deferred: readArray(row.deferred, readTask),
        goalCount: readNumber(row.goal_count),
      }
    }),
  }
}

export function readPlanningItem(value: unknown) {
  const row = readRecord(value)
  return {
    id: readString(row.id),
    title: readString(row.title),
    state: readEnum(row.state, decisionStates),
    comparison: readComparison(row.comparison),
    owner: row.owner ? readOwner(row.owner) : null,
    deadline: optionalText(row.deadline),
    chosen: row.chosen_option ? readOptionKey(row.chosen_option) : null,
    decidedAt: optionalText(row.decided_at),
    canDecide: readBoolean(row.can_decide ?? false),
  }
}

function readPlanning(value: unknown) {
  const row = readRecord(value)
  return {
    canManage: readBoolean(row.can_manage),
    tasksTruncated: readBoolean(row.tasks_truncated),
    sprint: row.sprint ? readSprint(row.sprint) : null,
    tasks: readArray(row.tasks, readTask),
    items: readArray(row.items, readPlanningItem),
    owners: readArray(row.owners, readOwner),
  }
}

export const planningQueryKey = (projectId: string) => [
  'project-planning',
  projectId,
]

export function projectPlanning(
  api: ApiClient,
  projectId: string,
  mode: PlanningMode,
  sprintId: string | undefined,
) {
  return queryOptions({
    queryKey: [...planningQueryKey(projectId), mode, sprintId],
    gcTime: 0,
    refetchOnMount: 'always' as const,
    queryFn: async ({ signal }) =>
      (
        await api.read('/projects/{project_id}/planning', readPlanning, {
          pathParams: { project_id: projectId },
          query: { mode, sprint_id: sprintId },
          signal,
        })
      ).data,
  })
}

export function planningFailure(error: unknown) {
  if (error instanceof ApiError) {
    if (error.kind === 'forbidden')
      return 'У вас нет права на это действие в проекте.'
    if (error.kind === 'not-found')
      return 'Проверьте доступ к спринту и задачам, затем обновите данные.'
    if (error.status === 409)
      return 'Состояние уже изменилось. Обновите список решений.'
    if (error.kind === 'validation') {
      const field = error.problem?.errors?.[0]?.field
      switch (field) {
        case '/tasks':
          return 'Проверьте набор и приоритеты незавершённых задач.'
        case '/goal':
          return 'Проверьте цель плана и отметки задач, которые ей помогают.'
        case '/dependencies':
          return 'Проверьте, что зависимости между задачами не образуют цикл.'
        case '/owner_id':
          return 'Выберите ответственного с доступом к спринту и задачам плана.'
        case '/deadline':
          return 'Укажите дату и время в будущем.'
        case undefined:
          break
      }
    }
  }
  return 'Не удалось сохранить или получить данные о плане. Попробуйте ещё раз.'
}

export type PlanningTask = ReturnType<typeof readTask>
export type PlanningOwner = ReturnType<typeof readOwner>
export type PlanningData = ReturnType<typeof readPlanning>
export type PlanComparison = ReturnType<typeof readComparison>
export type PlanningItem = ReturnType<typeof readPlanningItem>
export type PlanOptionKey = (typeof optionKeys)[number]
