import { openRecords } from '../../../test/open-records'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { getTask } from '@/shared/api'
import type { components, OpenCodes } from '@/shared/api'
import { routePaths, taskAnalysisLinks } from '@/shared/config'
import { TaskDetailLink } from '@/shared/ui'
import {
  currentUser,
  jsonResponse,
  lateTimelineEvent,
  problem,
  problemResponse,
  teams,
} from '../../../test/fixtures'
import { chooseOption } from '../../../test/choose-option'
import { mergeRequest } from '../../../test/task-changes-fixtures'
import {
  aprilEpic,
  epicMemberId,
  epicMemberTask,
  epicMRSummary,
  epicTask,
  epicTaskChange,
  terminalEpic,
} from '../../../test/epic-fixtures'
import {
  mrReference,
  pipelineReference,
  readyAt,
  readyEvent,
  taskDetail,
  taskHistory,
  taskId,
  taskPage,
  taskReference,
  taskTitle,
} from '../../../test/task-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
type Task = OpenCodes<Schema['TaskDetail']>
type Observation = Task['observations'][number]
const detailPath = taskAnalysisLinks.taskDetail(taskId)
const cleanups: (() => void)[] = []
function addSourceOpener(routes: RouteObject[], path: string): void {
  for (const route of routes) {
    if (route.path === path) {
      // The test supplies the source element, so no lazy route module is needed.
      delete route.lazy
      route.element = (
        <TaskDetailLink taskId={taskId}>
          Открыть задачу из источника
        </TaskDetailLink>
      )
    }
    if (route.children) addSourceOpener(route.children, path)
  }
}

const revision = '0193a5b0-7777-7000-8000-000000000013'

function mount({
  path = detailPath,
  sourceRoute,
  detail = taskDetail,
  loadTask = () => jsonResponse(detail),
  loadList = () => jsonResponse(taskPage),
  loadHistory = () => jsonResponse(taskHistory),
  linkedTask,
  loadLinkedHistory = () => jsonResponse(taskHistory),
  loadReadiness = () =>
    jsonResponse({
      demo_versions: [],
      tests: [],
      feedback: [],
      can_submit_feedback: false,
      feedback_has_more: false,
    } satisfies Schema['TaskReleaseReadiness']),
  user = currentUser,
}: {
  path?: string
  sourceRoute?: string
  detail?: Task
  loadTask?: () => Response
  loadList?: () => Response
  loadHistory?: (url: URL) => Response
  linkedTask?: Task
  loadLinkedHistory?: (url: URL) => Response
  loadReadiness?: (url: URL, init?: RequestInit) => Response
  user?: Schema['CurrentUser']
} = {}) {
  const fetcher = vi.fn<typeof fetch>().mockImplementation((input, init) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(jsonResponse(user))
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case '/api/v1/tasks':
        return Promise.resolve(loadList())
      case `/api/v1/tasks/${taskId}`:
        return Promise.resolve(loadTask())
      case `/api/v1/merge-requests/${mrReference.id}`:
        return Promise.resolve(jsonResponse(mergeRequest))
      case `/api/v1/merge-requests/${mrReference.id}/summary`:
        return Promise.resolve(jsonResponse(epicMRSummary))
      case `/api/v1/tasks/${taskId}/events`:
        return Promise.resolve(loadHistory(url))
      default:
        if (url.pathname.endsWith('/release-readiness')) {
          return Promise.resolve(loadReadiness(url, init))
        }
        if (linkedTask && url.pathname === `/api/v1/tasks/${linkedTask.id}`) {
          return Promise.resolve(jsonResponse(linkedTask))
        }
        if (
          linkedTask &&
          url.pathname === `/api/v1/tasks/${linkedTask.id}/events`
        ) {
          return Promise.resolve(loadLinkedHistory(url))
        }
        throw new Error(`Unexpected request: ${url.pathname}`)
    }
  })
  const runtime = createAppRuntime(fetcher)
  const routes = createAppRoutes(runtime)
  if (sourceRoute) addSourceOpener(routes, sourceRoute)
  const router = createMemoryRouter(routes, {
    initialEntries: [path],
  })
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  cleanups.push(() => {
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  })
  return { router, fetcher, runtime }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

it('keeps demo and production separate and saves project feedback to the selected task revision', async () => {
  const project = taskDetail.project_id
  if (!project) throw new Error('Expected the task fixture to have a project')
  const service = '0193a5b0-aaaa-7000-8000-000000000001'
  const currentSHA = 'a'.repeat(40)
  const priorSHA = 'b'.repeat(40)
  const deployment = {
    service_id: service,
    environment: 'demo-eu',
    revision: currentSHA,
    occurred_at: readyAt,
    merge_request_id: mrReference.id,
    source_url: 'https://sources.example/releases/new',
  } satisfies Schema['TaskReadinessDeployment']
  const previous = {
    ...deployment,
    revision: priorSHA,
    source_url: 'https://sources.example/releases/prior',
  }
  const feedback: Schema['TaskDemoFeedback'][] = []
  const { fetcher } = mount({
    user: { ...currentUser, actions: [...currentUser.actions, 'ci.read'] },
    loadReadiness: (url, init) => {
      const demo =
        url.searchParams.get('revision') === priorSHA ? previous : deployment
      if (init?.method === 'POST') {
        expect(url.pathname).toBe(
          `/api/v1/projects/${project}/tasks/${taskId}/release-readiness`,
        )
        if (typeof init.body !== 'string')
          throw new Error('Expected feedback JSON')
        const body = JSON.parse(init.body) as Schema['TaskDemoFeedbackInput']
        expect(body).toEqual({
          service_id: service,
          environment: 'demo-eu',
          revision: priorSHA,
          body: 'Проверили возврат',
        })
        expect(new Headers(init.headers).get('Idempotency-Key')).toMatch(
          /^[a-f0-9-]{36}$/u,
        )
        feedback.push({
          ...body,
          id: taskId,
          author_id: currentUser.user.id,
          author_name: 'Анна Смирнова',
          created_at: readyAt,
        })
        return jsonResponse(feedback[0], 201)
      }
      return jsonResponse({
        demo,
        demo_versions: [deployment, previous],
        tests:
          demo === deployment
            ? [
                {
                  id: pipelineReference.id,
                  ref: 'main',
                  sha: currentSHA,
                  started_at: null,
                },
              ]
            : [],
        feedback: feedback.filter((entry) => entry.revision === demo.revision),
        can_submit_feedback: true,
        feedback_has_more: false,
      } satisfies Schema['TaskReleaseReadiness'])
    },
  })
  const readiness = await screen.findByRole(
    'region',
    { name: 'Готовность к выпуску' },
    { timeout: 10_000 },
  )
  const card = within(readiness)
  expect(await card.findByText(currentSHA)).toBeInTheDocument()
  expect(
    card.getByText(
      'Доступных подтверждений выпуска этой версии в production пока нет.',
    ),
  ).toBeInTheDocument()
  expect(
    card.getByRole('link', { name: 'Результаты тестов, main' }),
  ).toHaveAttribute('href', expect.stringContaining('#test-executions'))
  expect(
    card.getByRole('link', { name: 'Открыть запись развёртывания' }),
  ).toHaveAttribute('href', deployment.source_url)
  await chooseOption(
    card.getByRole('combobox', { name: 'Демо-версия' }),
    `demo-eu, ${priorSHA.slice(0, 12)}`,
  )
  expect(await card.findByText(priorSHA)).toBeInTheDocument()
  expect(
    card.queryByRole('link', { name: 'Результаты тестов, main' }),
  ).not.toBeInTheDocument()
  fireEvent.change(
    card.getByRole('textbox', { name: 'Отзыв для участников проекта' }),
    { target: { value: 'Проверили возврат' } },
  )
  fireEvent.click(card.getByRole('button', { name: 'Сохранить отзыв' }))
  expect(await card.findByText('Проверили возврат')).toBeInTheDocument()
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    true,
  )
  await chooseOption(
    card.getByRole('combobox', { name: 'Демо-версия' }),
    'Последнее демо',
  )
  expect(await card.findByText(currentSHA)).toBeInTheDocument()
  expect(card.queryByText('Проверили возврат')).not.toBeInTheDocument()
})

it('opens an epic period count, loads the exact member history event, and returns to the selected count', async () => {
  const { router, fetcher } = mount({
    user: { ...currentUser, actions: [...currentUser.actions, 'mr.read'] },
    detail: epicTask,
    linkedTask: epicMemberTask,
    loadLinkedHistory: (url) =>
      jsonResponse({
        ...taskHistory,
        ...(url.searchParams.get('cursor') === 'closure'
          ? { data: [epicTaskChange] }
          : { data: [readyEvent], next_cursor: 'closure' }),
      }),
  })
  const epic = await screen.findByRole('region', { name: 'Эпик' })
  expect(within(epic).getByText('1 из 1')).toBeVisible()
  expect(
    within(epic).getByText(/Права в источниках ограничивают охват/u),
  ).toBeVisible()
  fireEvent.click(within(epic).getByText(/Завершено подзадач 0 из 1/u))
  expect(
    within(epic).getByText('Подзадача, PAY-75 Добавить сверку возврата'),
  ).toBeVisible()
  const matrix = within(epic).getByRole('table', {
    name: 'У каких задач есть изменения кода?',
  })
  fireEvent.click(
    within(matrix).getByRole('button', {
      name: 'Завершены, С видимым MR, 1',
    }),
  )
  expect(router.state.location.search).toContain('epic_mr=linked')
  expect(
    within(epic).getByText(/с видимым MR, прямых задач/u).textContent,
  ).toContain('прямых задач: 1')
  expect(
    within(matrix).queryByRole('button', { name: /Без видимого MR/u }),
  ).toBeNull()
  fireEvent.click(within(epic).getByRole('button', { name: 'Завершены (1)' }))
  const members = within(epic).getByRole('list', { name: 'Задачи в составе' })
  expect(within(members).getByRole('link', { name: /^PAY-75 /u })).toBeVisible()
  expect(within(members).queryByRole('link', { name: /^PAY-76 /u })).toBeNull()

  const flow = within(epic).getByRole('table', {
    name: 'Динамика состава по периодам',
  })
  expect(within(flow).getByText('Текущий период')).toBeVisible()
  const closure = within(flow).getByRole('button', {
    name: /Впервые завершены 1$/u,
  })
  fireEvent.click(closure)
  const evidence = await within(epic).findByRole('list', {
    name: 'События выбранного периода',
  })
  expect(evidence.children).toHaveLength(1)
  const historyUrl = `/tasks/${epicMemberId}?history_at=2026-11-01T10%3A00%3A00Z#task-history-event-${epicTaskChange.id}`
  const historyLink = within(evidence).getByRole('link', {
    name: 'История задачи',
  })
  expect(historyLink).toHaveAttribute('href', historyUrl)
  fireEvent.click(historyLink)
  await waitFor(
    () => {
      expect(router.state.location.pathname).toBe(`/tasks/${epicMemberId}`)
    },
    { timeout: 4_000 },
  )
  expect(
    await screen.findByRole(
      'heading',
      { name: /^PAY-75 /u },
      { timeout: 4_000 },
    ),
  ).toBeVisible()
  await waitFor(() => {
    expect(
      document.getElementById(`task-history-event-${epicTaskChange.id}`),
    ).toBeVisible()
  })
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/tasks/${epicMemberId}/events?cursor=closure`,
    expect.anything(),
  )
  expect(router.state.location.hash).toBe(
    `#task-history-event-${epicTaskChange.id}`,
  )

  const backToEpic = screen.getByRole('link', { name: 'Назад' })
  expect(backToEpic).toHaveAttribute(
    'href',
    expect.stringContaining(detailPath + '?'),
  )
  fireEvent.click(backToEpic)
  const returned = await screen.findByRole(
    'list',
    {
      name: 'События выбранного периода',
    },
    { timeout: 4_000 },
  )
  expect(
    within(returned).getByRole('link', { name: 'История задачи' }),
  ).toHaveAttribute('href', historyUrl)
  expect(
    new URLSearchParams(router.state.location.search).get('epic_event'),
  ).toBe('closed')
}, 12_000)

it('opens a confirmed MR at the supplied head from epic evidence and restores the period', async () => {
  const { router } = mount({
    detail: epicTask,
    user: { ...currentUser, actions: [...currentUser.actions, 'mr.read'] },
  })
  const epic = await screen.findByRole('region', { name: 'Эпик' })
  const table = within(epic).getByRole('table', {
    name: 'Динамика состава по периодам',
  })
  fireEvent.click(
    within(table).getByRole('button', { name: /Впервые завершены 1$/u }),
  )
  await openRecords('Список событий и задач')
  const evidence = await within(epic).findByRole('list', {
    name: 'События выбранного периода',
  })
  const mr = within(evidence).getByRole('link', {
    name: '!42 Перенос отчёта',
  })
  fireEvent.click(mr)
  expect(
    await screen.findByRole('heading', { name: /Сводка MR, ревизия 2/u }),
  ).toBeVisible()
  expect(
    new URLSearchParams(router.state.location.search).get('head_sha'),
  ).toBe(mergeRequest.head_sha)
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  const returned = await screen.findByRole('list', {
    name: 'События выбранного периода',
  })
  expect(
    within(returned).getByRole('link', { name: '!42 Перенос отчёта' }),
  ).toBeVisible()
}, 10_000)

it('shows a server UTC week across a month boundary and leaves unknown readiness empty', async () => {
  mount({ detail: epicTask })
  const epic = await screen.findByRole('region', { name: 'Эпик' })
  fireEvent.click(within(epic).getByRole('button', { name: 'По неделям' }))
  const table = within(epic).getByRole('table', {
    name: 'Динамика состава по периодам',
  })
  const creation = within(table).getByRole('button', { name: /Создано 1$/u })
  const closure = within(table).getByRole('button', {
    name: /Впервые завершены 1$/u,
  })
  expect(closure.closest('tr')).toBe(creation.closest('tr'))
  expect(creation.closest('tr')).toHaveTextContent('История неполная')
  expect(
    within(table).getByRole('columnheader', {
      name: 'Готовность к концу периода',
    }),
  ).toBeVisible()
  expect(closure.closest('tr')?.lastElementChild).toHaveTextContent('—')
  expect(closure.closest('tr')?.lastElementChild).toHaveTextContent(
    'Наблюдение продолжается (1)',
  )
  expect(
    Array.from(closure.closest('tr')?.children ?? []).at(-3),
  ).toHaveTextContent('—')
  expect(
    Array.from(closure.closest('tr')?.children ?? []).at(-2),
  ).toHaveTextContent('—')
})

it('opens exact April scope at month and week boundaries independently of current members', async () => {
  mount({ detail: aprilEpic })
  const epic = await screen.findByRole('region', { name: 'Эпик' })
  const table = within(epic).getByRole('table', {
    name: 'Динамика состава по периодам',
  })
  expect(
    within(table).getByRole('button', { name: /Готовность 4 из 8$/u }),
  ).toBeVisible()
  fireEvent.click(within(epic).getByRole('button', { name: 'По неделям' }))
  const first = within(table).getByRole('button', {
    name: /Готовность 3 из 5$/u,
  })
  expect(first.closest('tr')).toHaveTextContent(/60\s*%/u)
  expect(first.closest('tr')?.lastElementChild).toHaveTextContent(
    '1 из 3 (33,3',
  )
  const second = within(table).getByRole('button', {
    name: /Готовность 4 из 8$/u,
  })
  expect(second.closest('tr')).toHaveTextContent(/50\s*%/u)
  expect(
    within(table).getByRole('columnheader', {
      name: 'Открыто на конец периода',
    }),
  ).toBeVisible()
  const firstOpen = within(table).getByRole('button', {
    name: /Открыто на конец периода 2$/u,
  })
  const secondOpen = within(table).getByRole('button', {
    name: /Открыто на конец периода 4$/u,
  })
  expect(firstOpen.closest('tr')).toBe(first.closest('tr'))
  expect(secondOpen.closest('tr')).toBe(second.closest('tr'))
  fireEvent.click(first)
  const historical = await within(epic).findByRole('list', {
    name: 'Состав к концу периода',
  })
  expect(within(historical).getAllByRole('listitem')).toHaveLength(5)
  expect(
    within(historical).getAllByText('Завершена к концу периода'),
  ).toHaveLength(3)
  expect(
    within(historical).getByRole('link', { name: /^PAY-91 /u }),
  ).toBeVisible()
  expect(
    within(historical).queryByRole('link', { name: /^PAY-75 /u }),
  ).toBeNull()
  fireEvent.click(firstOpen)
  const open = await within(epic).findByRole('list', {
    name: 'Открытые к концу периода',
  })
  expect(open.children).toHaveLength(2)
  expect(within(open).queryByRole('link', { name: /^PAY-91 /u })).toBeNull()
  expect(within(open).getByRole('link', { name: /^PAY-94 /u })).toBeVisible()
  fireEvent.click(secondOpen)
  const secondCohort = await within(epic).findByRole('list', {
    name: 'Открытые к концу периода',
  })
  expect(secondCohort.children).toHaveLength(4)
  expect(
    within(secondCohort).queryByRole('link', { name: /^PAY-94 /u }),
  ).toBeNull()
  const chart = within(epic).getByRole('figure')
  fireEvent.click(
    within(chart).getByRole('button', { name: /в составе 8, завершено 4$/u }),
  )
  const changes = await within(epic).findByRole('region', {
    name: 'Изменения между снимками',
  })
  expect(changes).toHaveTextContent('Было завершено 3 из 5, стало 4 из 8')
  expect(changes).toHaveTextContent('Появились в составе (3)')
  expect(changes).toHaveTextContent('Перешли в завершённые (1)')
  const fromChart = await within(epic).findByRole('list', {
    name: 'Состав к концу периода',
  })
  expect(fromChart.children).toHaveLength(8)
  expect(
    within(fromChart).getAllByText('Завершена к концу периода'),
  ).toHaveLength(4)
})

it('keeps a terminal task in the historical scope and shows open work only for proven snapshots', async () => {
  mount({ detail: terminalEpic })
  const epic = await screen.findByRole('region', { name: 'Эпик' })
  fireEvent.click(within(epic).getByRole('button', { name: 'По неделям' }))
  const table = within(epic).getByRole('table', {
    name: 'Динамика состава по периодам',
  })
  const [unproven, proven] = within(table).getAllByRole('row').slice(1)
  expect(unproven?.children.item(7)).toHaveTextContent('—')
  if (!proven) throw new Error('Expected the proven April checkpoint')
  fireEvent.click(
    within(proven).getByRole('button', { name: /Готовность 3 из 5$/u }),
  )
  const scope = await within(epic).findByRole('list', {
    name: 'Состав к концу периода',
  })
  expect(scope.children).toHaveLength(5)
  const cancelledTask = within(scope).getByRole('link', { name: /^PAY-94 /u })
  expect(cancelledTask.closest('li')).toHaveTextContent(
    'Закрыта без результата',
  )
  fireEvent.click(
    within(proven).getByRole('button', {
      name: /Открыто на конец периода 1$/u,
    }),
  )
  const open = await within(epic).findByRole('list', {
    name: 'Открытые к концу периода',
  })
  expect(open.children).toHaveLength(1)
  expect(within(open).queryByRole('link', { name: /^PAY-94 /u })).toBeNull()
  expect(within(open).getByRole('link', { name: /^PAY-95 /u })).toBeVisible()
})

it('shows source task text as plain text with named relationships and description history', async () => {
  const relatedId = '0193a5b0-7777-7000-8000-000000000075'
  const description =
    'Шаг 1. Повторить callback.\nШаг 2. Сверить <b>одну</b> проводку.'
  mount({
    detail: {
      ...taskDetail,
      description,
      related_tasks: [
        {
          kind: 'issue_link',
          label: 'Блокируется проверкой сверки',
          to: { ...taskReference, id: relatedId, display_key: 'PAY-75' },
        },
      ],
    },
    loadHistory: () =>
      jsonResponse({
        ...taskHistory,
        data: [
          {
            ...readyEvent,
            object: taskReference,
            event_kind: 'field_change',
            field: 'description',
            before_value: null,
            after_value: null,
          },
        ],
      }),
  })

  const source = within(
    await screen.findByRole('region', { name: 'Описание задачи' }),
  )
  const body = source.getByText(description, { normalizer: (value) => value })
  expect(body).toHaveTextContent('<b>одну</b>')
  expect(body.querySelector('b')).toBeNull()
  const related = within(
    screen.getByRole('region', { name: 'Связанные задачи' }),
  )
  expect(related.getByText('Блокируется проверкой сверки')).toBeVisible()
  expect(related.getByRole('link', { name: /^PAY-75/u })).toHaveAttribute(
    'href',
    taskAnalysisLinks.taskDetail(relatedId),
  )
  const records = await openRecords('Список событий')
  expect(records.getByText('Описание обновлено')).toBeVisible()
})

it('shows the ready MR, the original ready event, and the GitLab reviewer action', async () => {
  mount()
  const observations = await screen.findByRole(
    'region',
    { name: 'Наблюдения' },
    { timeout: 3_000 },
  )
  const facts = within(observations)
  expect(
    facts.getByRole('heading', {
      name: 'MR готов к ревью, ревьюер не назначен',
    }),
  ).toBeVisible()
  expect(
    facts.getByRole('link', { name: '!42 Перенос отчёта, gitlab.example' }),
  ).toHaveAttribute('href', mrReference.source_url)
  expect(
    await facts.findByRole('link', { name: 'Готов к ревью, gitlab.example' }),
  ).toHaveAttribute('href', readyEvent.object.source_url)
  expect(
    facts.getByRole('link', { name: 'Назначить ревьюера' }),
  ).toHaveAttribute('href', mrReference.source_url)
  expect(screen.getByRole('link', { name: taskTitle })).toHaveAttribute(
    'href',
    taskDetail.source_url,
  )
  expect(screen.getByText('В работе', { exact: true })).toBeVisible()
  expect(screen.getByText('In Progress', { exact: true })).toBeVisible()
  expect(screen.getByText('Платформа', { selector: 'dd' })).toBeVisible()
})

it('finds ready evidence on a later page without opening more history', async () => {
  const newer = {
    ...lateTimelineEvent,
    event_time: '2026-11-07T12:00:00Z',
    observed_at: '2026-11-07T12:01:00Z',
  }
  const { fetcher } = mount({
    loadHistory: (url) => {
      const cursor = url.searchParams.get('cursor')
      return jsonResponse({
        ...taskHistory,
        ...(cursor === 'older'
          ? { data: [readyEvent], next_cursor: 'unrelated' }
          : { data: [newer], next_cursor: 'older' }),
      } satisfies Schema['TimelinePage'])
    },
  })
  const facts = within(
    await screen.findByRole('region', { name: 'Наблюдения' }),
  )
  expect(
    await facts.findByRole('link', { name: 'Готов к ревью, gitlab.example' }),
  ).toHaveAttribute('href', readyEvent.object.source_url)
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/tasks/${taskId}/events?cursor=older`,
    expect.anything(),
  )
  expect(fetcher).not.toHaveBeenCalledWith(
    `/api/v1/tasks/${taskId}/events?cursor=unrelated`,
    expect.anything(),
  )
})

it('continues looking for the ready event when a reviewer change shares its timestamp', async () => {
  mount({
    loadHistory: (url) =>
      jsonResponse({
        ...taskHistory,
        ...(url.searchParams.get('cursor') === 'ready'
          ? { data: [readyEvent] }
          : {
              data: [
                {
                  ...readyEvent,
                  id: lateTimelineEvent.id,
                  event_kind: 'reviewer_removed',
                },
              ],
              next_cursor: 'ready',
            }),
      } satisfies Schema['TimelinePage']),
  })
  const facts = within(
    await screen.findByRole('region', { name: 'Наблюдения' }),
  )
  expect(
    await facts.findByRole('link', { name: 'Готов к ревью, gitlab.example' }),
  ).toHaveAttribute('href', readyEvent.object.source_url)
})

it.each([
  [
    'awaiting_first_response',
    'request_review',
    'MR ждёт первого ответа человека',
    mrReference,
  ],
  ['ci_failed', 'check_pipeline', 'Pipeline упал', pipelineReference],
  ['ci_running', 'check_pipeline', 'Pipeline выполняется', pipelineReference],
  [
    'ci_passed_after_retry',
    'check_pipeline',
    'Pipeline успешен после повторных попыток',
    pipelineReference,
  ],
  [
    'missing_report',
    'restore_report',
    'Ожидаемый отчёт проверки не получен',
    pipelineReference,
  ],
  [
    'new_finding',
    'review_finding',
    'Новая находка в связанном MR',
    { ...mrReference, kind: 'finding' },
  ],
  ['blocked', 'resolve_blocker', 'Задача заблокирована', taskReference],
  ['over_target', 'review_target', 'Превышен целевой срок', taskReference],
] as const satisfies readonly (readonly [
  Schema['TaskDetail']['observations'][number]['kind'],
  Schema['TaskDetail']['observations'][number]['action'],
  string,
  Schema['ObjectRef'],
])[])(
  'labels the %s observation using the contract code',
  async (kind, action, label, basis) => {
    mount({
      detail: {
        ...taskDetail,
        observations: [{ kind, action, since: readyAt, basis: [basis] }],
      },
    })
    const observations = within(
      await screen.findByRole('region', { name: 'Наблюдения' }),
    )
    expect(observations.getByRole('heading', { name: label })).toBeVisible()
    expect(
      observations.getByRole('link', { name: new RegExp(basis.display_key) }),
    ).toHaveAttribute('href', basis.source_url)
    if (basis.kind === 'finding')
      expect(observations.getByText('(косвенная связь через MR)')).toBeVisible()
  },
)

it.each([
  [
    { kind: 'unknown', action: 'clarify_reason', basis: [taskReference] },
    'Что задерживает задачу?',
  ],
  [
    {
      kind: 'no_merge_request',
      action: 'link_merge_request',
      basis: [taskReference],
    },
    'Есть ли MR по задаче?',
  ],
  [
    {
      kind: 'unknown',
      action: 'clarify_reason',
      question: 'reviewer_assigned',
      basis: [mrReference],
    },
    'Назначен ли ревьюер в MR !42?',
  ],
] satisfies [Omit<Observation, 'since'>, string][])(
  'shows the missing question %j without diagnosing an unassigned reviewer',
  async (observation, question) => {
    mount({
      detail: {
        ...taskDetail,
        observations: [{ ...observation, since: null }],
      },
    })
    const observations = within(
      await screen.findByRole('region', { name: 'Наблюдения' }),
    )
    expect(observations.getByText(question)).toBeVisible()
    expect(observations.getByText('Проверенные факты')).toBeVisible()
    expect(
      observations.queryByText(/ревьюер не назначен/i),
    ).not.toBeInTheDocument()
  },
)

it('uses the generic template for a new observation code', async () => {
  mount({
    detail: {
      ...taskDetail,
      observations: [
        {
          kind: 'new_observation_code',
          since: null,
          basis: [mrReference],
          action: 'check_new_signal',
        },
      ],
    },
  })
  const observations = within(
    await screen.findByRole('region', { name: 'Наблюдения' }),
  )
  expect(
    observations.getByRole('heading', { name: 'new_observation_code' }),
  ).toBeVisible()
  expect(
    observations.getByRole('link', {
      name: '!42 Перенос отчёта, gitlab.example',
    }),
  ).toBeVisible()
  expect(observations.getByText('check_new_signal')).toBeVisible()
})

it('shows an open blocking interval with its start event and metric passport', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-04T12:00:00Z'))
  const blockEvent: Schema['TimelineEvent'] = {
    ...lateTimelineEvent,
    field: 'customfield_10020',
    after_value: 'Impediment',
    object: {
      ...taskReference,
      source_url: taskReference.source_url + '#change-23',
    },
  }
  mount({
    path: taskAnalysisLinks.taskDetail(taskId, { revision_id: revision }),
    detail: {
      ...taskDetail,
      blocked_intervals: [{ from: blockEvent.event_time, to: null }],
    },
    loadHistory: (url) =>
      jsonResponse({
        ...taskHistory,
        ...(url.searchParams.get('cursor') === 'block-start'
          ? { data: [blockEvent] }
          : { data: [readyEvent], next_cursor: 'block-start' }),
      } satisfies Schema['TimelinePage']),
  })
  const blocks = within(
    await screen.findByRole('region', { name: 'Блокировки' }),
  )
  expect(blocks.getByText('Открыта')).toBeVisible()
  expect(blocks.getByText('2 д 3 ч')).toBeVisible()
  expect(
    await blocks.findByRole('link', {
      name: 'Событие начала блокировки',
    }),
  ).toHaveAttribute('href', blockEvent.object.source_url)
  expect(blocks.getByRole('link', { name: 'Как рассчитано' })).toHaveAttribute(
    'href',
    `/reports/revisions/${revision}/metrics/T15`,
  )
})

it('describes missing start and target without a zero duration', async () => {
  mount({
    detail: {
      ...taskDetail,
      age_seconds: null,
      target: null,
      over_target: null,
    },
  })
  const timing = within(
    await screen.findByRole('region', { name: 'Возраст и срок' }),
  )
  expect(timing.getByText('Начало эпизода неизвестно')).toBeVisible()
  expect(timing.getByText('Целевой срок не задан')).toBeVisible()
  expect(
    timing.queryByRole('link', { name: 'Как рассчитано' }),
  ).not.toBeInTheDocument()
})

it('filters human and bot events across cursor pages while keeping their source links', async () => {
  const botEvent: Schema['TimelineEvent'] = {
    ...lateTimelineEvent,
    id: '0193a5b0-e1e1-7000-8000-000000000039',
    object: {
      ...pipelineReference,
      source_url: pipelineReference.source_url + '#job-23',
    },
    event_kind: 'pipeline_finished',
    field: null,
    before_value: null,
    after_value: null,
    event_time: '2026-10-03T09:00:00Z',
    actor: { account_id: null, kind: 'bot', display_name: 'CI bot' },
  }
  const { fetcher } = mount({
    loadHistory: (url) =>
      jsonResponse({
        ...taskHistory,
        ...(url.searchParams.get('cursor') === 'page-two'
          ? { data: [botEvent], next_cursor: null }
          : { data: [lateTimelineEvent, readyEvent], next_cursor: 'page-two' }),
      } satisfies Schema['TimelinePage']),
  })
  const history = within(
    await screen.findByRole('region', { name: 'История задачи' }),
  )
  const filter = await history.findByRole('combobox', { name: 'Вид участника' })
  await openRecords('Список событий')
  expect(history.getByText(/Граница истории/)).toBeVisible()
  expect(
    history.getByRole('link', { name: 'Открыть в example.atlassian.net' }),
  ).toHaveAttribute('href', lateTimelineEvent.object.source_url)
  expect(
    history.getByRole('link', { name: 'Открыть в gitlab.example' }),
  ).toHaveAttribute('href', readyEvent.object.source_url)
  await chooseOption(filter, 'Бот')
  expect(
    history.queryByText('Человек', { selector: 'span' }),
  ).not.toBeInTheDocument()
  fireEvent.click(history.getByRole('button', { name: 'Загрузить ещё' }))
  const botEventRow = await history.findByRole('listitem')
  expect(within(botEventRow).getByText('Бот')).toBeVisible()
  expect(
    history.getByRole('link', { name: 'Открыть в gitlab.example' }),
  ).toHaveAttribute('href', botEvent.object.source_url)
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/tasks/${taskId}/events?cursor=page-two`,
    expect.anything(),
  )
  await chooseOption(filter, 'Все участники')
  const rows = history.getAllByRole('listitem')
  expect(
    rows.map((row) => within(row).getByRole('link').getAttribute('href')),
  ).toEqual([
    readyEvent.object.source_url,
    botEvent.object.source_url,
    lateTimelineEvent.object.source_url,
  ])
})

const taskListLinkName = `${taskReference.display_key} ${taskReference.title}`

it('returns from the card to the same list filters and cursor', async () => {
  const source = '/tasks?sort=-age&status_meaning=active&cursor=page-one'
  const { router } = mount({ path: source })
  const opener = await screen.findByRole('link', { name: taskListLinkName })
  opener.focus()
  fireEvent.click(opener, { detail: 0 })
  expect(await screen.findByRole('heading', { name: taskTitle })).toBeVisible()
  expect(screen.getByText('Ирина Волкова')).toBeVisible()
  const back = screen.getByRole('link', { name: 'Назад' })
  back.focus()
  fireEvent.click(back, { detail: 0 })
  const restored = await screen.findByRole('link', { name: taskListLinkName })
  await waitFor(() => {
    expect(restored).toBeVisible()
  })
  expect(router.state.location.pathname + router.state.location.search).toBe(
    source,
  )
})

const unavailableHeading = { name: 'Объект или область недоступны' }
const diagnostic = '0193a5b0-7c2e-7d41-8a10-5e2f0c9d4b1'

it.each([
  [
    'not_found',
    404,
    'Not found',
    diagnostic + '4',
    'Не удалось открыть объект или область.',
  ],
  [
    'forbidden',
    403,
    'Action is not allowed',
    diagnostic + '3',
    'Это действие недоступно вашей роли.',
  ],
] as const)(
  'opens UI-04 on %s with the OpenAPI diagnostic code',
  async (code, status, title, correlationId, reason) => {
    const { router, fetcher } = mount({
      loadTask: () =>
        jsonResponse(
          {
            ...problem(code, status),
            title,
            detail: `${taskTitle} ${taskId}`,
            correlation_id: correlationId,
          },
          status,
          { 'Content-Type': 'application/problem+json' },
        ),
    })
    expect(await screen.findByRole('heading', unavailableHeading)).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByRole('alert')).toHaveTextContent(correlationId)
    expect(router.state.location.pathname).toBe('/access-denied')
    expect(screen.getByRole('main').outerHTML).not.toContain(taskId)
    expect(screen.queryByText(taskTitle)).not.toBeInTheDocument()
    expect(fetcher).not.toHaveBeenCalledWith(
      `/api/v1/tasks/${taskId}/events`,
      expect.anything(),
    )
  },
)

it('returns to the permitted list and restores the available opener after a 403', async () => {
  const source = '/tasks?sort=key'
  const { router } = mount({
    path: source,
    loadTask: () => problemResponse('forbidden', 403),
  })
  fireEvent.click(await screen.findByRole('link', { name: taskListLinkName }))
  expect(await screen.findByRole('heading', unavailableHeading)).toBeVisible()
  const back = screen.getByRole('button', { name: 'К списку' })
  back.focus()
  expect(back).toHaveFocus()
  fireEvent.click(back, { detail: 0 })
  const opener = await screen.findByRole('link', { name: taskListLinkName })
  await waitFor(() => {
    expect(opener).toBeVisible()
  })
  expect(router.state.location.pathname + router.state.location.search).toBe(
    source,
  )
})

it('evicts the closed task from the detail and list caches before Back and reopening', async () => {
  let denied = false
  const loadTask = vi.fn(() =>
    denied ? problemResponse('not_found', 404) : jsonResponse(taskDetail),
  )
  const source = '/tasks?sort=key'
  const { router, runtime } = mount({
    path: source,
    loadTask,
    loadList: () => jsonResponse(denied ? { ...taskPage, data: [] } : taskPage),
  })
  fireEvent.click(await screen.findByRole('link', { name: taskListLinkName }), {
    detail: 0,
  })
  expect(await screen.findByRole('heading', { name: taskTitle })).toBeVisible()
  const query = getTask(runtime.api, taskId)
  denied = true
  await act(() =>
    runtime.queryClient.refetchQueries({
      queryKey: query.queryKey,
      exact: true,
    }),
  )
  expect(await screen.findByRole('heading', unavailableHeading)).toBeVisible()
  expect(
    runtime.queryClient.getQueryCache().findAll({ queryKey: ['tasks'] }),
  ).toHaveLength(0)
  expect(screen.getByRole('main').outerHTML).not.toContain(taskId)
  expect(screen.queryByText(taskTitle)).not.toBeInTheDocument()

  await act(() => router.navigate(-1))
  expect(router.state.location.pathname + router.state.location.search).toBe(
    source,
  )
  expect(await screen.findByRole('heading', { name: 'Задачи' })).toBeVisible()
  await waitFor(() => {
    expect(
      runtime.queryClient.getQueriesData({
        queryKey: ['tasks', 'list'],
      })[0]?.[1],
    ).toMatchObject({ data: [] })
  })
  expect(screen.getByRole('main').outerHTML).not.toContain(taskId)
  expect(screen.queryByText(taskTitle)).not.toBeInTheDocument()

  await act(() => router.navigate(detailPath))
  expect(await screen.findByRole('heading', unavailableHeading)).toBeVisible()
  expect(loadTask).toHaveBeenCalledTimes(3)
  expect(screen.queryByText(taskTitle)).not.toBeInTheDocument()
})

it.each([
  [routePaths.teamReport, '/reports/team?date=2026-10-01#tasks'],
  [
    routePaths.metricCohort,
    `/reports/revisions/${revision}/metrics/T14/points/2026-10-01?cursor=page-two#row`,
  ],
  [
    routePaths.projectTimeline,
    '/timeline?date=2026-10-01&actor_kind=bot#history',
  ],
])(
  'restores the link from %s with its URL and focus',
  async (sourceRoute, source) => {
    const { router } = mount({ path: source, sourceRoute })
    const label = 'Открыть задачу из источника'
    fireEvent.click(await screen.findByRole('link', { name: label }))
    await screen.findByRole('heading', { name: taskTitle })
    fireEvent.click(screen.getByRole('link', { name: 'Назад' }))
    expect(await screen.findByRole('link', { name: label })).toBeVisible()
    const { pathname, search, hash } = router.state.location
    expect(pathname + search + hash).toBe(source)
  },
)

it('ведёт из требования в отмеченные тесты выбранной сборки', async () => {
  mount({
    user: {
      ...currentUser,
      actions: ['session.read', 'tasks.read', 'ci.read'],
    },
    detail: {
      ...taskDetail,
      requirement_runs: [
        {
          id: pipelineReference.id,
          ref: 'main',
          sha: 'a'.repeat(40),
          started_at: readyAt,
        },
      ],
    },
  })
  const link = await screen.findByRole('link', {
    name: /main \(aaaaaaaaaaaa\)/,
  })
  const url = new URL((link as HTMLAnchorElement).href)
  expect(url.pathname).toBe('/pipelines/' + pipelineReference.id)
  expect(url.searchParams.get('requirement')).toBe('CORE-15')
  expect(url.hash).toBe('#test-executions')
})

it('renders collected Jira headings, checklists and tables in the task description', async () => {
  mount({
    detail: {
      ...taskDetail,
      description_document: [
        { kind: 'heading', depth: 0, level: 3 },
        { kind: 'text', depth: 1, text: 'Приёмка эпика' },
        { kind: 'checklist', depth: 0 },
        { kind: 'check', depth: 1, checked: true },
        { kind: 'text', depth: 2, text: 'Проверить сборку' },
        { kind: 'table', depth: 0 },
        { kind: 'row', depth: 1 },
        { kind: 'cell', depth: 2 },
        { kind: 'text', depth: 3, text: 'Frontend' },
      ],
    },
  })
  const section = within(
    await screen.findByRole('region', { name: 'Описание задачи' }),
  )
  expect(section.getByRole('heading', { name: 'Приёмка эпика' })).toBeVisible()
  expect(
    section.getByRole('checkbox', { name: 'Проверить сборку' }),
  ).toBeChecked()
  expect(section.getByRole('cell', { name: 'Frontend' })).toBeVisible()
})

it('separates later link edits from the work history and keeps them accessible', async () => {
  mount({
    loadHistory: () =>
      jsonResponse({
        ...taskHistory,
        data: [
          {
            ...readyEvent,
            object: taskReference,
            event_kind: 'link_change',
            field: 'issuelinks',
          },
          {
            ...lateTimelineEvent,
            object: taskReference,
            event_kind: 'created',
            field: null,
          },
        ],
      }),
  })
  const history = within(
    await screen.findByRole('region', { name: 'История задачи' }),
  )
  const expand = await history.findByRole('button', {
    name: 'Показать изменения связей и полей (1)',
  })
  await openRecords('Список событий')
  expect(history.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.click(expand)
  expect(history.getAllByRole('listitem')).toHaveLength(2)
  expect(
    within(history.getByRole('list')).getByText('Изменение связи'),
  ).toBeVisible()
})
