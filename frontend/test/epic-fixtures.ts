import type { components } from '../src/shared/api'
import { mergeRequest } from './task-changes-fixtures'
import { mrReference, readyEvent, taskDetail, taskId } from './task-fixtures'

type Schema = components['schemas']
type Period = NonNullable<
  NonNullable<Schema['TaskDetail']['epic']>['flow']
>['periods'][number]

const noReopenRate = {
  follow_up_days: 30,
  numerator: 0,
  denominator: 0,
  immature: 0,
  incomplete: 0,
  value: null,
  partial: false,
} satisfies Period['reopen_rate']

export const epicMemberId = '0193a5b0-7777-7000-8000-000000000075'
export const epicSubtaskId = '0193a5b0-7777-7000-8000-000000000076'
const member = {
  kind: 'task',
  id: epicMemberId,
  display_key: 'PAY-75',
  title: 'Добавить сверку возврата',
  source_url: 'https://jira.example/browse/PAY-75',
} satisfies Schema['ObjectRef']
const subtask = {
  kind: 'task',
  id: epicSubtaskId,
  display_key: 'PAY-76',
  title: 'Проверить спорную проводку',
  source_url: 'https://jira.example/browse/PAY-76',
} satisfies Schema['ObjectRef']

export const epicTaskChange = {
  ...readyEvent,
  id: '0193a5b0-7777-7000-8000-000000000080',
  object: member,
  event_kind: 'field_change',
  field: 'status',
  before_value: 'In Progress',
  after_value: 'Done',
  event_time: '2026-11-01T10:00:00Z',
  observed_at: '2026-11-01T10:03:00Z',
} satisfies Schema['TimelineEvent']

export const epicMemberTask = {
  ...taskDetail,
  id: epicMemberId,
  key: member.display_key,
  title: member.title,
  source_url: member.source_url,
  status: { native_id: '5', name: 'Done', meaning: 'done' },
  observations: [],
  links: taskDetail.links.map((link) => ({
    ...link,
    from_object_id: epicMemberId,
  })),
} satisfies Schema['TaskDetail']

export const epicMRSummary = {
  id: '0193a5b0-7777-7000-8000-000000000081',
  merge_request_id: mrReference.id,
  revision_no: 2,
  head_sha: mergeRequest.head_sha,
  base_sha: null,
  built_at: '2026-11-06T12:00:00Z',
  status: 'ready',
  pipeline_state: 'complete',
  stale_reason: null,
  access_limited: false,
  access_notes: [],
  redactions: [],
  publication: {
    status: 'not_requested',
    external_id: null,
    error_code: null,
    published_at: null,
  },
  coverage_changed_lines: {
    state: 'NOT_EVALUATED',
    reason_code: 'report_missing',
    value: null,
    unit: 'ratio',
    numerator: null,
    denominator: null,
    n: null,
    bound: null,
    low_sample: false,
    excluded_count: 0,
    missing_count: 0,
  },
  ci: null,
  items: [],
  not_evaluated: [],
} satisfies Schema['MergeRequestSummary']

export const epicTask = {
  ...taskDetail,
  id: taskId,
  key: 'PAY-50',
  title: 'Возвраты без ручной сверки',
  task_type: 'Epic',
  observations: [],
  links: [],
  epic: {
    kind: 'epic',
    as_of: '2026-11-05T00:00:00Z',
    access_limited: true,
    members: [
      {
        task: member,
        status: epicMemberTask.status,
        relation: 'child',
        merge_requests: [
          { object: mrReference, head_sha: mergeRequest.head_sha },
        ],
      },
      {
        task: subtask,
        status: {
          native_id: '8',
          name: 'Waiting for bank',
          meaning: 'blocked',
        },
        relation: 'subtask',
        parent_task_id: epicMemberId,
      },
    ],
    flow: {
      from: '2026-10-01T00:00:00Z',
      to: '2026-11-05T00:00:00Z',
      partial: true,
      periods: [
        {
          from: '2026-10-01T00:00:00Z',
          to: '2026-11-01T00:00:00Z',
          created: 1,
          added: 0,
          removed: 0,
          closed: 0,
          reopened: 0,
          scope: 1,
          done: 0,
          progress: 0,
          partial: false,
          reopen_rate: noReopenRate,
          events: [
            { task: member, at: '2026-10-30T08:00:00Z', kind: 'created' },
          ],
        },
        {
          from: '2026-11-01T00:00:00Z',
          to: '2026-11-05T00:00:00Z',
          created: 0,
          added: 1,
          removed: 0,
          closed: 1,
          reopened: 0,
          scope: null,
          done: null,
          progress: null,
          partial: true,
          reopen_rate: { ...noReopenRate, immature: 1, partial: true },
          events: [
            {
              task: member,
              at: epicTaskChange.event_time,
              kind: 'closed',
              event_id: epicTaskChange.id,
            },
            { task: subtask, at: '2026-11-03T08:00:00Z', kind: 'added' },
          ],
        },
      ],
      weeks: [
        {
          from: '2026-10-26T00:00:00Z',
          to: '2026-11-02T00:00:00Z',
          created: 1,
          added: 0,
          removed: 0,
          closed: 1,
          reopened: 0,
          scope: null,
          done: null,
          progress: null,
          partial: true,
          reopen_rate: { ...noReopenRate, immature: 1, partial: true },
          events: [
            { task: member, at: '2026-10-30T08:00:00Z', kind: 'created' },
            {
              task: member,
              at: epicTaskChange.event_time,
              kind: 'closed',
              event_id: epicTaskChange.id,
            },
          ],
        },
      ],
    },
  },
} satisfies Schema['TaskDetail']

const aprilMembers = [
  'Сверка банковских возвратов',
  'Идентификатор спорной проводки',
  'Повтор обработки ответа банка',
  'Отложенные возвраты по QR',
  'Контроль двойных возвратов',
  'Состояние частичного возврата',
  'Ручное подтверждение проводки',
  'Проверка расчёта комиссии',
].map((title, index) => {
  const suffix = String(91 + index)
  return {
    ...member,
    id: '0193a5b0-7777-7000-8000-0000000000' + suffix,
    display_key: 'PAY-' + suffix,
    title,
    source_url: member.source_url.replace(/75$/u, suffix),
  }
})

function aprilPeriod(
  from: string,
  to: string,
  scope: number,
  done: number,
  events: Period['events'],
  numerator = 0,
): Period {
  const denominator = events.filter(({ kind }) => kind === 'closed').length
  return {
    from,
    to,
    scope,
    done,
    progress: done / scope,
    partial: false,
    created: 0,
    added: events.filter(({ kind }) => kind === 'added').length,
    removed: 0,
    closed: denominator,
    reopened: events.filter(({ kind }) => kind === 'reopened').length,
    events,
    reopen_rate: {
      ...noReopenRate,
      denominator,
      numerator,
      value: denominator ? numerator / denominator : null,
    },
    snapshot_members: aprilMembers
      .slice(0, scope)
      .map((task, index) => ({ task, done: index < done })),
  }
}

const aprilFirstWeek = aprilMembers.slice(0, 3).map((task, index) => ({
  task,
  at: `2026-04-${String(7 + index).padStart(2, '0')}T10:00:00Z`,
  kind: 'closed' as const,
}))
const aprilSecondWeek: Period['events'] = [
  ...aprilMembers.slice(5).map((task) => ({
    task,
    at: '2026-04-14T10:00:00Z',
    kind: 'added' as const,
  })),
  ...aprilMembers.slice(0, 1).map((task) => ({
    task,
    at: '2026-04-16T10:00:00Z',
    kind: 'reopened' as const,
  })),
  ...aprilMembers.slice(3, 4).map((task) => ({
    task,
    at: '2026-04-17T10:00:00Z',
    kind: 'closed' as const,
  })),
]

export const aprilEpic = {
  ...epicTask,
  epic: {
    ...epicTask.epic,
    flow: {
      from: '2026-04-01T00:00:00Z',
      to: epicTask.epic.flow.to,
      partial: true,
      periods: [
        aprilPeriod(
          '2026-04-01T00:00:00Z',
          '2026-05-01T00:00:00Z',
          8,
          4,
          [...aprilFirstWeek, ...aprilSecondWeek],
          1,
        ),
        ...epicTask.epic.flow.periods,
      ],
      weeks: [
        aprilPeriod(
          '2026-04-06T00:00:00Z',
          '2026-04-13T00:00:00Z',
          5,
          3,
          aprilFirstWeek,
          1,
        ),
        aprilPeriod(
          '2026-04-13T00:00:00Z',
          '2026-04-20T00:00:00Z',
          8,
          4,
          aprilSecondWeek,
        ),
        ...epicTask.epic.flow.weeks,
      ],
    },
  },
} satisfies Schema['TaskDetail']

const firstCheckpoint = aprilPeriod(
  '2026-04-06T00:00:00Z',
  '2026-04-13T00:00:00Z',
  5,
  3,
  aprilFirstWeek,
  1,
)
const { snapshot_members: firstSnapshot, ...firstNumbers } = firstCheckpoint

export const terminalEpic = {
  ...aprilEpic,
  epic: {
    ...aprilEpic.epic,
    flow: {
      ...aprilEpic.epic.flow,
      weeks: [
        {
          ...firstNumbers,
          snapshot_members:
            firstSnapshot?.map((row) =>
              row.task.display_key === 'PAY-94'
                ? { ...row, terminal_without_delivery: true as const }
                : row,
            ) ?? [],
        },
        {
          ...firstNumbers,
          from: '2026-04-13T00:00:00Z',
          to: '2026-04-20T00:00:00Z',
          closed: 0,
          events: [],
          reopen_rate: noReopenRate,
          partial: true,
        },
      ],
    },
  },
} satisfies Schema['TaskDetail']
