import { pasteCalendar } from '../../../test/paste-calendar'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import type { components } from '@/shared/api'
import { routePaths, taskAnalysisLinks } from '@/shared/config'
import {
  currentUser,
  jsonResponse,
  problemResponse,
  projects,
  teams,
} from '../../../test/fixtures'
import { chooseOption } from '../../../test/choose-option'
import { mergeRequest } from '../../../test/task-changes-fixtures'
import {
  taskDetail,
  taskHistory,
  taskId,
  taskTitle,
} from '../../../test/task-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
type QueuePage = Schema['MergeRequestPage']

const teamId = taskDetail.team_id ?? ''
const projectId = taskDetail.project_id ?? ''
const period = {
  from: '2026-10-01T00:00:00Z',
  to: '2026-11-01T00:00:00Z',
}
const queuePath = taskAnalysisLinks.mergeRequestQueue({
  team_id: teamId,
  project_id: projectId,
  ...period,
})
const reportPath = `/api/v1/teams/${teamId}/report`
const withoutReviewer = {
  ...mergeRequest,
  review_wait: { ...mergeRequest.review_wait, kind: 'no_reviewer' },
} satisfies Schema['MergeRequest']
const secondWithoutReviewer = {
  ...withoutReviewer,
  id: '0193a5b0-b0b0-7000-8000-000000000008',
  iid: 43,
  title: 'Проверка очереди',
  source_url: 'https://gitlab.example/core/-/merge_requests/43',
  review_wait: { ...withoutReviewer.review_wait, wait_seconds: 3600 },
} satisfies Schema['MergeRequest']
// The API represents a missing reviewer field through the waiting kind.
const withoutAssignmentField = {
  ...mergeRequest,
  id: '0193a5b0-b0b0-7000-8000-000000000009',
  iid: 44,
  title: 'Источник без поля ревьюеров',
  source_url: 'https://gitlab.example/core/-/merge_requests/44',
  ready_at: null,
  review_wait: {
    ...mergeRequest.review_wait,
    kind: 'awaiting_first_response',
    since: mergeRequest.opened_at,
    fallback_open: true,
  },
} satisfies Schema['MergeRequest']

const page = (
  data: Schema['MergeRequest'][],
  next_cursor: string | null = null,
): QueuePage => ({
  data,
  next_cursor,
  access_limited: false,
  access_notes: [],
})
function readQueue({ searchParams }: URL) {
  if (searchParams.get('review_wait') === 'awaiting_first_response')
    return jsonResponse(page([withoutAssignmentField]))
  if (searchParams.get('cursor') === 'next-reviewers')
    return jsonResponse(page([secondWithoutReviewer]))
  return jsonResponse(page([withoutReviewer], 'next-reviewers'))
}

const pointStart = '2026-10-05T00:00:00Z'
const metric = (
  metric_id: string,
  value: number,
  overrides: Partial<Schema['MetricValue']>,
  estimator?: string,
): Schema['MetricSeries'] => ({
  metric_id,
  definition_version: 1,
  unit: overrides.unit ?? 'count',
  ...(estimator ? { estimator } : {}),
  points: [
    {
      point_start: pointStart,
      value: {
        state: 'ASSESSED',
        value,
        unit: 'count',
        numerator: null,
        denominator: null,
        n: 2,
        bound: null,
        low_sample: true,
        excluded_count: 0,
        missing_count: 0,
        reason_code: null,
        ...overrides,
      },
    },
  ],
})
const report = {
  team_id: teamId,
  period,
  step: 'week',
  revision: {
    id: '0193a5b0-a1a1-7000-8000-000000000002',
    series_id: '0193a5b0-a2a2-7000-8000-000000000001',
    revision_no: 31,
    as_of: period.to,
    published_at: '2026-11-08T03:40:00Z',
    loading: false,
    irreproducible_reason: null,
  },
  grouping: 'current_structure',
  metrics: [
    metric(
      'A07',
      7200,
      { unit: 'seconds', reason_code: 'first_external_response' },
      'p50',
    ),
    metric(
      'A07',
      10800,
      { unit: 'seconds', reason_code: 'first_external_response' },
      'p85',
    ),
    metric('A05', 3, { n: 3 }),
    metric('A10', 0.25, { unit: 'ratio', numerator: 1, denominator: 4, n: 4 }),
  ],
  access_limited: false,
  access_notes: [],
} satisfies Schema['TeamReport']

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  sessionStorage.clear()
})

function mount({
  path = queuePath,
  list = readQueue,
  readReport = () => jsonResponse(report),
  retrospective,
}: {
  path?: string
  list?: (url: URL) => Response
  readReport?: () => Response
  retrospective?: (init: RequestInit | undefined) => Response
} = {}) {
  const requests: URL[] = []
  function respond(input: RequestInfo | URL, init?: RequestInit) {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    requests.push(url)
    if (
      retrospective &&
      url.pathname.startsWith(`/api/v1/projects/${projectId}/retro-experiments`)
    )
      return retrospective(init)
    switch (url.pathname) {
      case '/api/v1/me':
        return jsonResponse({
          ...currentUser,
          actions: [
            ...currentUser.actions,
            'mr.read',
            ...(retrospective ? ['retro.manage'] : []),
          ],
        })
      case '/api/v1/teams':
        return jsonResponse(teams)
      case '/api/v1/projects':
        return jsonResponse(projects)
      case '/api/v1/merge-requests':
        return list(url)
      case reportPath:
        return readReport()
      case `/api/v1/tasks/${taskId}`:
        return jsonResponse(taskDetail)
      case `/api/v1/tasks/${taskId}/events`:
        return jsonResponse(taskHistory)
      case `/api/v1/merge-requests/${mergeRequest.id}`:
        return jsonResponse(mergeRequest)
      default:
        throw new Error(`Unexpected URL ${url.pathname}`)
    }
  }
  const runtime = createAppRuntime((input, init) =>
    Promise.resolve(respond(input, init)),
  )
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: [path],
  })
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  function dispose() {
    const index = cleanups.indexOf(dispose)
    if (index !== -1) cleanups.splice(index, 1)
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  }
  cleanups.push(dispose)
  return { router, requests, dispose }
}

const noReviewerGroup = () =>
  within(screen.getByRole('region', { name: 'Нет ревьюера' }))
const firstResponseGroup = () =>
  within(screen.getByRole('region', { name: 'Ждёт первого ответа человека' }))

it('requests both open groups for the shell project, longest waits first', async () => {
  const { requests } = mount()
  await screen.findByRole('link', { name: /!44/ }, { timeout: 5000 })
  expect(
    await noReviewerGroup().findByRole('link', { name: /!42/ }),
  ).toBeVisible()
  expect(
    noReviewerGroup().queryByRole('link', { name: /!44/ }),
  ).not.toBeInTheDocument()
  expect(firstResponseGroup().getByRole('link', { name: /!44/ })).toBeVisible()
  expect(
    firstResponseGroup().queryByRole('link', { name: /!42/ }),
  ).not.toBeInTheDocument()

  const calls = requests.filter(
    (url) => url.pathname === '/api/v1/merge-requests',
  )
  expect(calls.map((url) => Object.fromEntries(url.searchParams))).toEqual([
    {
      project_id: projectId,
      review_wait: 'no_reviewer',
      state: 'open',
      sort: '-wait',
      limit: '25',
    },
    {
      project_id: projectId,
      review_wait: 'awaiting_first_response',
      state: 'open',
      sort: '-wait',
      limit: '25',
    },
  ])
})

it('renders the order returned by the API after switching wait direction', async () => {
  mount({
    list: (url) => {
      if (url.searchParams.get('review_wait') === 'awaiting_first_response')
        return readQueue(url)
      const rows =
        url.searchParams.get('sort') === 'wait'
          ? [secondWithoutReviewer, withoutReviewer]
          : [withoutReviewer, secondWithoutReviewer]
      return jsonResponse(page(rows))
    },
  })
  await screen.findByRole('link', { name: /!42/ })
  const titles = () =>
    noReviewerGroup()
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent)
  expect(titles()).toEqual(['!42 · Перенос отчёта', '!43 · Проверка очереди'])

  await chooseOption(
    screen.getByRole('combobox', { name: 'Сортировка' }),
    'Сначала самые короткие',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await waitFor(() => {
    expect(titles()).toEqual(['!43 · Проверка очереди', '!42 · Перенос отчёта'])
  })
})

it('labels fallback age and exposes the contract GitLab link and author kind', async () => {
  mount()
  expect(await screen.findByText('1 д 22 ч (от открытия)')).toBeVisible()
  expect(firstResponseGroup().getByText('Открыт MR')).toBeVisible()
  expect(firstResponseGroup().getByText('Build Bot')).toBeVisible()
  expect(firstResponseGroup().getByText('Бот')).toBeVisible()
  expect(
    firstResponseGroup().getByRole('link', {
      name: 'Открыть обсуждение в источнике',
    }),
  ).toHaveAttribute('href', withoutAssignmentField.source_url)
  expect(
    await noReviewerGroup().findByRole('link', {
      name: 'Назначить ревьюера в источнике',
    }),
  ).toHaveAttribute('href', withoutReviewer.source_url)
})

it('shows separate periods and sample details when classic is requested', async () => {
  const { requests } = mount({ path: queuePath + '#classic' })
  const result = within(
    await screen.findByRole('region', { name: 'Полученные ответы на ревью' }),
  )
  expect(await result.findByText('Половина ответов получена за')).toBeVisible()
  expect(result.getByText('2 ч')).toBeVisible()
  expect(result.getByText('85 % ответов получены за')).toBeVisible()
  expect(result.getByText('3 ч')).toBeVisible()
  expect(result.getAllByText('n = 2')).toHaveLength(2)
  expect(result.getByText('Первый внешний ответ')).toBeVisible()
  expect(result.getByText('Запросы в очереди ревью')).toBeVisible()
  expect(result.getByText('Доля MR без ревьюера')).toBeVisible()
  expect(result.getByText('1', { selector: 'dd' })).toBeVisible()
  expect(result.getByText('4', { selector: 'dd' })).toBeVisible()
  expect(result.getAllByText('Малая выборка')).toHaveLength(4)
  expect(
    noReviewerGroup().queryByText('Половина ответов получена за'),
  ).not.toBeInTheDocument()
  expect(
    requests.find((url) => url.pathname === reportPath)?.searchParams,
  ).toEqual(
    new URLSearchParams({ ...period, step: 'week', project_id: projectId }),
  )
})

it('показывает карточки ревью с детализацией без перехода к несуществующей точке', async () => {
  mount({ path: queuePath + '#visual' })
  const card = within(
    await screen.findByRole('article', { name: 'Доля MR без ревьюера' }),
  )
  expect(card.getByText(/25\s*%/)).toBeVisible()
  expect(card.getByText('Малая выборка')).toBeVisible()
  expect(card.getByText('Числитель').nextElementSibling).toHaveTextContent('1')
  expect(card.getByText('Знаменатель').nextElementSibling).toHaveTextContent(
    '4',
  )
  expect(card.queryByRole('button')).toBeNull()
})

it('announces restricted access without exposing a count for the group', async () => {
  mount({
    list: (url) =>
      url.searchParams.get('review_wait') === 'no_reviewer'
        ? jsonResponse({
            ...page([]),
            access_limited: true,
            access_notes: [{ code: 'source_access_lost' }],
          } satisfies QueuePage)
        : jsonResponse(page([])),
  })
  expect(await screen.findByText('Есть закрытые результаты.')).toBeVisible()
  expect(
    noReviewerGroup().getByText('Подключение к источнику потеряло доступ.'),
  ).toBeVisible()
  expect(
    noReviewerGroup().getByText('На странице нет доступных MR.'),
  ).toBeVisible()
  expect(noReviewerGroup().queryByText(/получено \d/i)).not.toBeInTheDocument()
  expect(firstResponseGroup().getByText('Нет MR в ожидании')).toBeVisible()
})

it('preserves independent pagination and size for the two groups', async () => {
  const { router } = mount()
  await screen.findByRole('link', { name: /!42/ })
  expect(
    await firstResponseGroup().findByRole('link', { name: /!44/ }),
  ).toBeVisible()
  fireEvent.click(
    noReviewerGroup().getByRole('button', { name: 'Следующая страница' }),
  )
  expect(
    await noReviewerGroup().findByRole('link', { name: /!43/ }),
  ).toBeVisible()
  expect(
    noReviewerGroup().getByRole('heading', { name: 'Нет ревьюера' }),
  ).toBeVisible()
  expect(
    within(noReviewerGroup().getByRole('navigation')).getByRole('status'),
  ).toHaveTextContent('Страница 2. Получено 1')
  expect(
    within(firstResponseGroup().getByRole('navigation')).getByRole('status'),
  ).toHaveTextContent('Страница 1. Получено 1')
  await chooseOption(
    firstResponseGroup().getByLabelText('Строк на странице'),
    '50',
  )
  const search = new URLSearchParams(router.state.location.search)
  expect(search.get('no_reviewer_cursor')).toBe('next-reviewers')
  expect(search.get('awaiting_first_response_limit')).toBe('50')
  fireEvent.click(
    noReviewerGroup().getByRole('button', { name: 'Предыдущая страница' }),
  )
  expect(
    await noReviewerGroup().findByRole('link', { name: /!42/ }),
  ).toBeVisible()
  expect(
    firstResponseGroup().getByLabelText('Строк на странице'),
  ).toHaveTextContent('50')
})

it('restores wait kind, sort and cursor from the address in a fresh router', async () => {
  const first = mount()
  await screen.findByRole('link', { name: /!42/ })
  await chooseOption(
    screen.getByRole('combobox', { name: 'Вид ожидания' }),
    'Нет ревьюера',
  )
  await chooseOption(
    screen.getByRole('combobox', { name: 'Сортировка' }),
    'Сначала самые короткие',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await noReviewerGroup().findByRole('link', { name: /!42/ })
  fireEvent.click(
    noReviewerGroup().getByRole('button', { name: 'Следующая страница' }),
  )
  await noReviewerGroup().findByRole('link', { name: /!43/ })
  const { pathname, search } = first.router.state.location
  first.dispose()

  const second = mount({ path: pathname + search })
  expect(await screen.findByRole('link', { name: /!43/ })).toBeVisible()
  expect(screen.getByLabelText('Сортировка')).toHaveTextContent(
    'Сначала самые короткие',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  expect(screen.getByLabelText('Вид ожидания')).toHaveTextContent(
    'Нет ревьюера',
  )
  expect(
    screen.queryByRole('region', { name: 'Ждёт первого ответа человека' }),
  ).not.toBeInTheDocument()
  const call = second.requests.find(
    (url) => url.pathname === '/api/v1/merge-requests',
  )
  expect(call?.searchParams.get('sort')).toBe('wait')
  expect(call?.searchParams.get('cursor')).toBe('next-reviewers')
})

it('retries a failed group on the same address and keeps the other results available', async () => {
  let attempts = 0
  const { router } = mount({
    list: (url) => {
      if (
        url.searchParams.get('review_wait') === 'no_reviewer' &&
        ++attempts === 1
      )
        return problemResponse('internal_error', 500)
      return readQueue(url)
    },
  })
  const group = within(
    await screen.findByRole('region', { name: 'Нет ревьюера' }),
  )
  const retry = await group.findByRole('button', {
    name: 'Повторить',
  })
  expect(
    await firstResponseGroup().findByRole('link', { name: /!44/ }),
  ).toBeVisible()
  fireEvent.click(retry)
  expect(
    await noReviewerGroup().findByRole('link', { name: /!42/ }),
  ).toBeVisible()
  expect(router.state.location.pathname + router.state.location.search).toBe(
    queuePath,
  )
})

it('keeps the queue available when the team report is forbidden', async () => {
  mount({ readReport: () => problemResponse('forbidden', 403) })
  expect(await screen.findByText('Отчёт команды недоступен')).toBeVisible()
  expect(
    screen.queryByText('Половина ответов получена за'),
  ).not.toBeInTheDocument()
  expect(await screen.findByRole('link', { name: /!42/ })).toBeVisible()
})

it('returns from the task project queue to the original card after changing sort', async () => {
  const path = taskAnalysisLinks.taskDetail(taskId, period)
  const { router, requests } = mount({ path })
  const queueLink = await screen.findByRole('link', {
    name: 'Очередь ревью проекта',
  })
  screen.getByRole('main').scrollTop = 320
  queueLink.focus()
  fireEvent.click(queueLink)
  await screen.findByRole('link', { name: /!42/ })
  expect(router.state.location.pathname).toBe(routePaths.mergeRequestQueue)
  expect(
    requests
      .find((url) => url.pathname === '/api/v1/merge-requests')
      ?.searchParams.get('project_id'),
  ).toBe(projectId)
  await chooseOption(
    screen.getByRole('combobox', { name: 'Сортировка' }),
    'Сначала самые короткие',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  expect(
    await screen.findByRole('heading', { name: new RegExp(taskTitle) }),
  ).toBeVisible()
  expect(router.state.location.pathname + router.state.location.search).toBe(
    path,
  )
  const restoredLink = await screen.findByRole('link', {
    name: 'Очередь ревью проекта',
  })
  await waitFor(() => {
    expect(restoredLink).toBeVisible()
    expect(screen.getByRole('main').scrollTop).toBe(320)
  })
})

it('records a review experiment from a queue row and publishes its decision in the project', async () => {
  const cutoff = '2026-11-05T00:00:00Z'
  const baseline = { from: period.from, to: '2026-10-10T00:00:00Z' }
  const follow_up = { from: '2026-10-20T00:00:00Z', to: period.to }
  const sample: Schema['RetroReviewSample'] = {
    coverage: 'available',
    eligible: 5,
    measured: 5,
    responded: 4,
    missing: 0,
    pending: 0,
  }
  const comparison: Schema['RetroComparison'] = {
    method: 'first_human_response_v1',
    response_kind: 'review',
    observation_seconds: 172800,
    measured_at: cutoff,
    observation_ends_at: cutoff,
    knowledge_sequence: 123,
    baseline: { ...sample, response_rate: 0.8, median_seconds: 7200 },
    follow_up: { ...sample, response_rate: 1, median_seconds: 3600 },
    low_sample: false,
    response_rate_delta: 0.2,
    median_seconds_delta: -3600,
  }
  let current: Schema['RetroExperiment'] | undefined
  const send = vi.fn<(init: RequestInit | undefined) => Response>((init) => {
    if (init?.method === 'POST') {
      expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy()
      if (typeof init.body !== 'string') throw new Error('Expected JSON')
      expect(JSON.parse(init.body)).toEqual({
        evidence_mr_id: withoutReviewer.id,
        change: 'Назначать дежурного по ревью',
        hypothesis: 'Ожидание станет короче',
        baseline: {
          from: '2026-10-01T00:00:00.000Z',
          to: '2026-10-10T00:00:00.000Z',
        },
        follow_up: {
          from: '2026-10-20T00:00:00.000Z',
          to: '2026-11-01T00:00:00.000Z',
        },
      })
      current = {
        project_id: projectId,
        id: '0193a5b0-1111-7000-8000-000000000033',
        change: 'Назначать дежурного по ревью',
        hypothesis: 'Ожидание станет короче',
        created_at: cutoff,
        created_by: currentUser.user.id,
        evidence: {
          mr_id: withoutReviewer.id,
          area_id: withoutReviewer.area.id,
          title: withoutReviewer.title,
          head_sha: withoutReviewer.head_sha,
          wait_kind: 'no_reviewer',
          since: period.from,
          wait_seconds: 3600,
          fallback_open: false,
          observed_at: cutoff,
        },
        baseline,
        follow_up,
        comparison,
      }
      return jsonResponse(current, 201)
    }
    if (init?.method === 'PUT' && current) {
      if (typeof init.body !== 'string') throw new Error('Expected JSON')
      expect(JSON.parse(init.body)).toEqual({
        outcome: 'keep',
        reason: 'Первый ответ вдвое быстрее',
      })
      current = {
        ...current,
        decision: {
          outcome: 'keep',
          reason: 'Первый ответ вдвое быстрее',
          decided_at: cutoff,
          decided_by: currentUser.user.id,
        },
      }
      return jsonResponse(current)
    }
    return jsonResponse({
      data: current ? [current] : [],
      access_limited: false,
      can_manage: true,
    })
  })
  mount({ retrospective: send })
  await screen.findByRole('region', { name: 'Нет ревьюера' })
  fireEvent.click(
    await noReviewerGroup().findByRole('button', {
      name: /Создать эксперимент по MR/,
    }),
  )
  await screen.findByRole('heading', { name: 'Новый эксперимент' })
  fireEvent.change(screen.getByLabelText('Что меняем в процессе ревью'), {
    target: { value: 'Назначать дежурного по ревью' },
  })
  fireEvent.change(screen.getByLabelText('Какой результат ожидаем'), {
    target: { value: 'Ожидание станет короче' },
  })
  const baselineForm = within(
    screen.getByRole('group', { name: 'Базовый период' }),
  )
  const followUpForm = within(
    screen.getByRole('group', { name: 'Период проверки' }),
  )
  pasteCalendar(baselineForm.getByLabelText('Начало (UTC)'), '01.10.2026 00:00')
  pasteCalendar(
    baselineForm.getByLabelText('Окончание (UTC)'),
    '10.10.2026 00:00',
  )
  pasteCalendar(followUpForm.getByLabelText('Начало (UTC)'), '20.10.2026 00:00')
  pasteCalendar(
    followUpForm.getByLabelText('Окончание (UTC)'),
    '01.11.2026 00:00',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Создать эксперимент' }))

  const card = within(
    await screen.findByRole('article', {
      name: 'Назначать дежурного по ревью',
    }),
  )
  expect(
    card.getAllByText('Достаточная история · измерено 5 из 5', {
      selector: 'td',
    }),
  ).toHaveLength(2)
  expect(card.getByText('+20 п. п.')).toBeVisible()
  expect(card.getByText('−1 ч')).toBeVisible()
  await chooseOption(
    card.getByRole('combobox', { name: 'Что делаем дальше' }),
    'Сохранить изменение',
  )
  fireEvent.change(card.getByLabelText('Причина решения'), {
    target: { value: 'Первый ответ вдвое быстрее' },
  })
  fireEvent.click(card.getByRole('button', { name: 'Зафиксировать решение' }))
  expect(await card.findByRole('heading', { name: 'Решение' })).toBeVisible()
  expect(
    card.getByText('Первый ответ вдвое быстрее', { selector: 'p' }),
  ).toBeVisible()
})

it('в новом виде меняет период сразу для всех рядов ревью без повторения карточек', async () => {
  const later = '2026-10-12T00:00:00Z'
  const metrics = report.metrics.map((series) => ({
    ...series,
    points: series.points.flatMap((point) => [
      point,
      {
        ...point,
        point_start: later,
        value: {
          ...point.value,
          value: series.metric_id === 'A10' ? 0.5 : 5,
          numerator: series.metric_id === 'A10' ? 2 : null,
        },
      },
    ]),
  }))
  mount({
    path: queuePath + '#visual',
    readReport: () => jsonResponse({ ...report, metrics }),
  })
  const card = within(
    await screen.findByRole('article', { name: 'Доля MR без ревьюера' }),
  )
  expect(card.getByText(/^50\s*%$/)).toBeVisible()
  expect(card.getByText(/\+25 п. п./)).toBeVisible()
  const slider = card.getByRole('slider')
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  expect(card.getByText(/^25\s*%$/)).toBeVisible()
  expect(
    within(
      screen.getByRole('article', { name: 'Запросы в очереди ревью' }),
    ).getByText('3 шт.'),
  ).toBeVisible()
  fireEvent.keyDown(slider, { key: 'End' })
  expect(card.getByText(/^50\s*%$/)).toBeVisible()
})

it('по умолчанию связывает сравнение P50 и P85 с составом очереди и таблицей периодов', async () => {
  const later = '2026-10-12T00:00:00Z'
  const metrics = [
    metric('A06', 3600, { unit: 'seconds' }, 'p50'),
    metric('A06', 7200, { unit: 'seconds' }, 'p85'),
    metric('A05', 4, {}),
    metric('A10', 0.25, { unit: 'ratio', numerator: 1, denominator: 4 }),
  ].map((series) => ({
    ...series,
    points: series.points.flatMap((point) => [
      point,
      { ...point, point_start: later },
    ]),
  }))
  mount({
    path: queuePath,
    readReport: () => jsonResponse({ ...report, metrics }),
  })
  const plot = await screen.findByRole('slider', {
    name: 'Динамика ожидания ревью',
  })
  expect(screen.queryByText('Полученные ответы на ревью')).toBeNull()
  expect(plot).toHaveAttribute('aria-valuenow', '1')
  const bars = screen.getAllByRole('button', {
    name: /С ревьюером 3, без ревьюера 1/,
  })
  fireEvent.keyDown(plot, { key: 'Home' })
  expect(bars[0]).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByText('Детализация и сравнение периодов'))
  const table = await screen.findByRole('table', {
    name: 'Детализация и сравнение периодов',
  })
  expect(within(table).getAllByRole('row')).toHaveLength(3)
})
