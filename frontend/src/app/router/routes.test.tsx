import { openRecords } from '../../../test/open-records'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { useQuery, focusManager } from '@tanstack/react-query'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createBrowserRouter, createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { listTeams, listServices } from '@/shared/api'
import type { components } from '@/shared/api'
import { routePaths, taskAnalysisLinks } from '@/shared/config'
import {
  connectionExample,
  receiptExample,
  syncStatusExample,
} from '../../../test/admin-fixtures'
import {
  currentUser,
  projects,
  teams,
  jsonResponse,
  problemResponse,
} from '../../../test/fixtures'
import {
  taskId,
  taskDetail,
  taskHistory,
  taskTitle,
  taskPage,
} from '../../../test/task-fixtures'
import {
  anchorDetail,
  emptyCorpus,
  service,
} from '../../../test/documentation-fixtures'
import { secretDetail } from '../../../test/finding-fixtures'
import { emptyAttempts, noReports } from '../../../test/pipeline-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import type { AppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'
import { deferred } from '../../../test/deferred'
import { chooseOption } from '../../../test/choose-option'

beforeAll(async () => {
  // Keep the first transform of the lazy route outside DOM assertion timeouts.
  await import('@/pages/team-report')
})

const cleanups: (() => void)[] = []
const [team] = teams.data
const [project] = projects.data
if (!team || !project) throw new Error('Expected one team and project fixture')
const timelineApiPath = `/api/v1/projects/${project.id}/timeline`
const processOwnerRole = {
  role: 'process_owner',
  team_id: team.id,
  project_id: null,
  service_id: null,
  assigned_at: '2026-10-01T09:00:00Z',
} as const
const admin = {
  ...currentUser,
  actions: [
    ...currentUser.actions,
    'org.manage',
    'users.manage',
    'installation.read',
    'process.manage',
  ],
  roles: [...currentUser.roles, processOwnerRole],
}
const adminWithoutAreas = {
  ...admin,
  areas: { teams: [], projects: [], services: [] },
}
const secondTeam = {
  ...team,
  id: '0193a5b0-3333-7000-8000-000000000002',
  name: 'Другая команда',
}
type CurrentUserResponse = components['schemas']['CurrentUser']
const scopedProcessOwner: CurrentUserResponse = {
  ...currentUser,
  actions: [...currentUser.actions, 'process.manage'],
  areas: { ...currentUser.areas, teams: [team, secondTeam] },
  roles: [
    ...currentUser.roles,
    processOwnerRole,
    {
      role: 'dev_lead',
      team_id: secondTeam.id,
      project_id: null,
      service_id: null,
      assigned_at: '2026-10-01T09:00:00Z',
    },
  ],
}

function mockApi(
  user: CurrentUserResponse = currentUser,
  availableTeams = teams.data,
  requestProjects?: () => Promise<Response>,
) {
  return vi.fn<typeof fetch>().mockImplementation((input) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(jsonResponse(user))
      case '/api/v1/users':
        return Promise.resolve(
          jsonResponse({
            data: [{ ...user.user, id: '123' }],
            next_cursor: null,
          }),
        )
      case '/api/v1/users/123/roles':
        return Promise.resolve(jsonResponse({ data: [] }, 200, { ETag: '"1"' }))
      case '/api/v1/services':
        return Promise.resolve(jsonResponse({ data: [], next_cursor: null }))
      case '/api/v1/me/source-links':
        return Promise.resolve(jsonResponse({ data: [] }))
      case '/api/v1/installation/protocols/latest':
        return Promise.resolve(problemResponse('not_found', 404))
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse({ ...teams, data: availableTeams }))
      case '/api/v1/projects':
        if (requestProjects) return requestProjects()
        return Promise.resolve(
          jsonResponse(
            url.searchParams.get('team_id') === team?.id
              ? projects
              : { ...projects, data: [] },
          ),
        )
      case `/api/v1/connections/${connectionExample.id}`:
        return Promise.resolve(
          jsonResponse(connectionExample, 200, { ETag: '"1"' }),
        )
      case `/api/v1/connections/${syncStatusExample.connection_id}/sync-status`:
        return Promise.resolve(jsonResponse(syncStatusExample))
      case '/api/v1/connections':
      case '/api/v1/ingest-conflicts':
      case '/api/v1/receipts':
      case `/api/v1/receipts/${receiptExample.id}/records`:
      case '/api/v1/saved-views':
        return Promise.resolve(jsonResponse({ data: [], next_cursor: null }))
      case `/api/v1/receipts/${receiptExample.id}`:
        return Promise.resolve(
          jsonResponse({ ...receiptExample, conflict_count: 1 }),
        )
      case '/api/v1/saved-views/view-1':
        return Promise.resolve(problemResponse('not_found', 404))
      case timelineApiPath:
      case '/api/v1/projects/second-project/timeline':
        return Promise.resolve(jsonResponse({ ...taskHistory, data: [] }))
      case '/api/v1/tasks':
        return Promise.resolve(jsonResponse(taskPage))
      case `/api/v1/tasks/${taskId}`:
        return Promise.resolve(jsonResponse(taskDetail))
      case `/api/v1/tasks/${taskId}/events`:
        return Promise.resolve(jsonResponse(taskHistory))
      case '/api/v1/session/logout':
        return Promise.resolve(new Response(null, { status: 204 }))
      default:
        throw new Error(`Unexpected request: ${url.pathname}`)
    }
  })
}
function mount(
  path: string,
  fetcher: typeof fetch = mockApi(admin),
  previousPath?: string,
) {
  const runtime = createAppRuntime(fetcher)
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: previousPath ? [previousPath, path] : [path],
  })
  return renderRouter(router, runtime)
}

function renderRouter(
  router: ReturnType<typeof createMemoryRouter>,
  runtime: AppRuntime,
) {
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  const dispose = () => {
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  }
  cleanups.push(dispose)
  return { runtime, router, dispose }
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
  focusManager.setFocused(undefined)
  vi.restoreAllMocks()
})

it('keeps the saved theme when personal settings cannot be written', async () => {
  const key =
    'craftpulse.workspace-preferences.' +
    JSON.stringify([currentUser.user.id, currentUser.organization.id])
  localStorage.setItem(key, JSON.stringify({ version: 1, theme: 'light' }))
  const write = Reflect.get(Storage.prototype, 'setItem')
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(function (this: Storage, name, value) {
      if (name === key)
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      write.call(this, name, value)
    })
  mount('/', mockApi())
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Личные настройки' }),
  )
  const [dark] = dialog.getAllByRole('radio', { name: 'Тёмная' })
  if (!dark) throw new Error('Expected the dark theme control')

  fireEvent.click(dark)
  expect(dialog.getByRole('alert')).toHaveTextContent(
    'Не удалось сохранить настройки на этом устройстве',
  )
  expect(dark).not.toBeChecked()
  expect(localStorage.getItem(key)).toContain('"theme":"light"')

  storage.mockRestore()
  fireEvent.click(dark)
  expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  expect(dark).toBeChecked()
  expect(localStorage.getItem(key)).toContain('"theme":"dark"')
})

it('keeps the overview preset when storage rejects selection and lets the user retry', async () => {
  const key =
    'craftpulse.workspace-preferences.' +
    JSON.stringify([currentUser.user.id, currentUser.organization.id])
  const original = JSON.stringify({
    version: 1,
    onboardingDone: true,
    preset: 'original',
  })
  localStorage.setItem(key, original)
  const write = Reflect.get(Storage.prototype, 'setItem')
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(function (this: Storage, name, value) {
      if (name === key)
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      write.call(this, name, value)
    })
  mount(
    `/?team_id=${team.id}&project_id=${project.id}&view=tasks`,
    mockApi({
      ...currentUser,
      actions: [...currentUser.actions, 'findings.read'],
    }),
  )
  const picker = await screen.findByLabelText('Пресет обзора')
  const epics = { name: 'Эпики проекта' }
  const error = 'Не удалось сохранить пресет на этом устройстве.'
  expect(await screen.findByRole('heading', epics)).toBeVisible()

  await chooseOption(picker, 'Техлид')
  expect(screen.getByText(error, { exact: false })).toHaveAttribute(
    'role',
    'alert',
  )
  expect(picker).toHaveTextContent('Исходный обзор')
  expect(screen.getByRole('heading', epics)).toBeVisible()
  expect(localStorage.getItem(key)).toBe(original)

  storage.mockRestore()
  await chooseOption(picker, 'Техлид')
  expect(screen.queryByText(error, { exact: false })).not.toBeInTheDocument()
  expect(picker).toHaveTextContent('Техлид')
  expect(screen.queryByRole('heading', epics)).not.toBeInTheDocument()
  expect(localStorage.getItem(key)).toContain('"preset":"tech_lead"')
})

it('preserves a long custom preset name after reopening and changing the theme', async () => {
  const name =
    'Еженедельный обзор задач, сборок и проверок для команды разработки craftPulse'
  const key =
    'craftpulse.workspace-preferences.' +
    JSON.stringify([currentUser.user.id, currentUser.organization.id])
  const path = `/?team_id=${team.id}&project_id=${project.id}&view=tasks`
  const { dispose } = mount(path, mockApi())

  expect(
    screen.queryByRole('button', { name: 'Создать свой пресет' }),
  ).not.toBeInTheDocument()
  fireEvent.click(await screen.findByLabelText('Пресет обзора'))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Создать свой пресет' }),
  )
  const editor = within(
    await screen.findByRole('dialog', { name: 'Свой пресет обзора' }),
  )
  fireEvent.change(editor.getByRole('textbox', { name: 'Название' }), {
    target: { value: name },
  })
  fireEvent.click(editor.getByRole('button', { name: 'Сохранить пресет' }))
  expect(screen.getByLabelText('Пресет обзора')).toHaveTextContent(name)
  dispose()

  mount(path, mockApi())
  const picker = await screen.findByLabelText('Пресет обзора')
  expect(picker).toHaveTextContent(name)
  fireEvent.click(picker)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Изменить свой пресет' }),
  )
  const reopened = within(
    await screen.findByRole('dialog', { name: 'Свой пресет обзора' }),
  )
  expect(reopened.getByRole('textbox', { name: 'Название' })).toHaveValue(name)
  fireEvent.click(reopened.getByRole('button', { name: 'Отмена' }))
  fireEvent.click(screen.getByRole('button', { name: 'Настройки' }))
  const settings = within(
    await screen.findByRole('dialog', { name: 'Личные настройки' }),
  )
  const [light] = settings.getAllByRole('radio', { name: 'Светлая' })
  if (!light) throw new Error('Expected the light theme control')

  fireEvent.click(light)
  expect(light).toBeChecked()
  expect(JSON.parse(localStorage.getItem(key) ?? 'null')).toMatchObject({
    customPreset: { name },
    preset: 'custom',
    theme: 'light',
  })
})

it('keeps the legacy overview view and direct chart link with a role preset', async () => {
  const overviewPath = `/?team_id=${team.id}&project_id=${project.id}&view=tasks`
  const fetcher = mockApi({
    ...currentUser,
    actions: [...currentUser.actions, 'findings.read'],
  })
  const { router } = mount(overviewPath, fetcher)
  const preset = await screen.findByLabelText('Пресет обзора')
  await chooseOption(preset, 'Техлид')
  expect(router.state.location.search).toContain('view=tasks')
  expect(
    screen.queryByRole('heading', { name: 'Эпики проекта' }),
  ).not.toBeInTheDocument()

  await act(async () => {
    await router.navigate(overviewPath + '#project-epics')
  })
  expect(
    await screen.findByRole('heading', { name: 'Эпики проекта' }),
  ).toBeVisible()
  expect(router.state.location.hash).toBe('#project-epics')
  expect(router.state.location.search).toContain('view=tasks')
})

describe('application routes', () => {
  it.each([
    ['/', 'Обзор'],
    ['/login', 'Вход'],
    ['/login/example', 'Вход'],
    ['/session-expired', 'Сессия завершилась'],
    ['/access-denied', 'Объект или область недоступны'],
    ['/installation', 'Диагностика установки'],
    ['/organization/structure', 'Структура рабочего пространства'],
    ['/users', 'Пользователи и роли'],
    ['/users/123', 'Пользователи и роли'],
    [`/settings/process?team_id=${team.id}`, 'Настройки процесса'],
    [`/settings/targets?team_id=${team.id}`, 'Целевые сроки'],
    [`/reports/team?team_id=${team.id}`, 'Отчёт команды'],
    ['/reports/revisions/r1/metrics/T08', 'Паспорт показателя'],
    [
      '/reports/revisions/r1/metrics/T08/points/2026-10-01T00:00:00Z',
      'Когорта точки',
    ],
    ['/reports/saved-views', 'Сохранённые срезы'],
    ['/reports/saved-views/view-1', 'Отчёт команды'],
  ])('opens %s directly', async (path, heading) => {
    mount(path)
    expect(
      await screen.findByRole('heading', { name: heading, level: 1 }),
    ).toBeInTheDocument()
  })

  it('opens a CI receipt at its historical MR head and links to the pipeline', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      // jsdom does not implement viewport scrolling.
    })
    const head = 'a'.repeat(40)
    const mr = '0193a5b0-b0b0-7000-8000-000000000001'
    const pipeline = '0193a5b0-c0c0-7000-8000-000000000001'
    const summaryPath = '/merge-requests/' + mr + '/summary?head_sha=' + head
    const count = (value: number): components['schemas']['MetricValue'] => ({
      state: 'ASSESSED',
      value,
      unit: 'count',
      numerator: null,
      denominator: null,
      n: null,
      bound: null,
      low_sample: false,
      excluded_count: 0,
      missing_count: 0,
      reason_code: null,
    })
    const baseApi = mockApi({
      ...currentUser,
      actions: ['session.read', 'mr.read', 'ci.read'],
    })
    const fetcher = vi.fn<typeof fetch>().mockImplementation((input, init) => {
      if (input === '/api/v1' + summaryPath) {
        return Promise.resolve(
          jsonResponse({
            id: '0193a5b0-d0d0-7000-8000-000000000001',
            merge_request_id: mr,
            revision_no: 1,
            head_sha: head,
            base_sha: null,
            built_at: null,
            status: 'stale',
            pipeline_state: 'complete',
            stale_reason: 'new_head',
            ci: {
              pipeline_id: pipeline,
              outcome: 'success',
              attempts: 1,
              retried_jobs: 0,
            },
            publication: {
              status: 'failed',
              error_code: 'write_permission_missing',
              published_at: null,
              external_id: null,
            },
            tests: {
              passed: count(12),
              failed: count(0),
              errored: count(0),
              skipped: count(1),
            },
            change: {
              lines_added: count(24),
              lines_removed: count(5),
              files_changed: count(3),
              complexity_increased_functions: count(2),
              new_clone_groups: {
                ...count(0),
                state: 'NOT_EVALUATED',
                value: null,
                reason_code: 'incomparable_base',
              },
            },
            coverage_changed_lines: {
              ...count(0.75),
              state: 'PROVISIONAL',
              unit: 'ratio',
              numerator: 18,
              denominator: 24,
            },
            expected: { missing_checks: count(0), missing_reports: count(1) },
            last_good: {
              head_sha: 'b'.repeat(40),
              revision_no: 2,
              built_at: '2026-11-08T12:35:00Z',
            },
            not_evaluated: [
              { analysis_kind: 'code', reason_code: 'scan_failed' },
            ],
            access_limited: true,
            access_notes: [{ code: 'restricted_by_access' }],
            redactions: ['items'],
            items: [
              {
                item_no: 1,
                item_kind: 'ci_attempts',
                rule_id: null,
                location: null,
                rank: null,
                finding_id: null,
                severity: null,
              },
            ],
          } satisfies components['schemas']['MergeRequestSummary']),
        )
      }
      if (input === '/api/v1/pipelines/' + pipeline) {
        return Promise.resolve(
          jsonResponse({
            id: pipeline,
            ref_name: 'feature',
            sha: head,
            merge_request_id: mr,
            outcome: 'success',
            native_status: 'success',
            started_at: null,
            finished_at: null,
            attempts_total: 1,
            retried_jobs: 0,
            allowed_failures: 0,
            attempt_history: 'complete',
            reports: [],
            tests: {
              state: 'NOT_EVALUATED',
              passed: null,
              failed: null,
              error: null,
              skipped: null,
            },
            source_url: null,
          } satisfies components['schemas']['Pipeline']),
        )
      }
      if (input === '/api/v1/pipelines/' + pipeline + '/attempts?limit=100') {
        return Promise.resolve(jsonResponse(emptyAttempts))
      }
      return baseApi(input, init)
    })

    mount(summaryPath, fetcher)
    expect(
      await screen.findByRole('heading', {
        name: 'Сводка MR, ревизия 1',
        level: 1,
      }),
    ).toBeInTheDocument()
    expect(screen.getByTitle(head)).toBeInTheDocument()
    expect(screen.getByTitle('b'.repeat(40))).toBeInTheDocument()
    expect(screen.getByText('Историческая сводка')).toBeInTheDocument()
    expect(
      screen.getByText('Нет права записи, сводка доступна только на сайте.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Есть закрытые результаты.')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: 'Тесты' })).toBeInTheDocument()
    expect(screen.getByText('Прошли').nextElementSibling).toHaveTextContent(
      '12',
    )
    expect(screen.getByText('Упали').nextElementSibling).toHaveTextContent('0')
    expect(
      screen.getByText('Добавленные строки').nextElementSibling,
    ).toHaveTextContent('24')
    const structurePanel = screen.getByRole('heading', {
      name: 'Размер и структура изменения',
    }).parentElement
    if (!structurePanel) throw new Error('Missing change structure')
    fireEvent.click(
      within(structurePanel).getByText(
        'Почему некоторые показатели недоступны',
      ),
    )
    expect(
      within(structurePanel).getByText(
        /Новые группы дубликатов · Нет сопоставимого результата/u,
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Покрытие изменённых строк' })
        .nextElementSibling,
    ).toHaveTextContent(/75\s*%.*частично.*18 из 24/)
    expect(
      screen.getByText('Отчёты, которые не получены').nextElementSibling,
    ).toHaveTextContent('1')
    expect(screen.getByText('Анализ завершился с ошибкой')).toBeInTheDocument()

    const pipelineLink = screen.getByRole('link', { name: 'Открыть сборку' })
    pipelineLink.focus()
    fireEvent.click(pipelineLink, { detail: 0 })
    expect(
      await screen.findByRole('heading', { name: 'Сборка CI', level: 1 }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Успешно')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    const restored = await screen.findByRole('link', {
      name: 'Открыть сборку',
    })
    await waitFor(() => {
      expect(restored).toBeVisible()
    })
  })

  it('never requests private data on a public route', async () => {
    const fetcher = vi.fn<typeof fetch>()
    mount('/login/example', fetcher)
    expect(
      await screen.findByRole('heading', { name: 'Вход' }),
    ).toBeInTheDocument()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('aborts a pending task read when navigating away from its route', async () => {
    const pending = deferred<Response>()
    const aborted = vi.fn()
    const baseFetch = mockApi({
      ...currentUser,
      actions: ['session.read', 'tasks.read'],
    })
    const fetcher = vi.fn<typeof fetch>((url, options) => {
      if (url !== `/api/v1/tasks/${taskId}`) return baseFetch(url, options)
      options?.signal?.addEventListener('abort', aborted, { once: true })
      return pending.promise
    })
    const { runtime, router } = mount(
      taskAnalysisLinks.taskDetail(taskId, { project_id: project.id }),
      fetcher,
    )
    await waitFor(() => {
      expect(
        fetcher.mock.calls.find(
          ([url]) => url === `/api/v1/tasks/${taskId}`,
        )?.[1]?.signal,
      ).toBeInstanceOf(AbortSignal)
    })
    await act(async () => {
      await router.navigate(routePaths.login)
    })
    await screen.findByRole('heading', { name: 'Вход' })
    expect(aborted).toHaveBeenCalledOnce()
    await act(async () => {
      pending.resolve(problemResponse('auth_required', 401))
      await pending.promise
    })
    expect(runtime.session.getSnapshot()).toBe('authenticated')
  })

  it('redirects a protected deep link without a session and preserves its complete relative URL', async () => {
    const path = '/organization/structure?team=123#form'
    const { router, runtime } = mount(
      path,
      vi
        .fn<typeof fetch>()
        .mockImplementation(() =>
          Promise.resolve(problemResponse('auth_required', 401)),
        ),
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Сессия завершилась',
      }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(routePaths.sessionExpired)
    expect(
      new URLSearchParams(router.state.location.search).get('return_to'),
    ).toBe(path)
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('does not show server detail on a session verification error', async () => {
    mount(
      '/users',
      vi
        .fn<typeof fetch>()
        .mockImplementation(() =>
          Promise.resolve(problemResponse('future_error', 500)),
        ),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось проверить сессию',
    )
    expect(document.body.textContent).not.toContain('private-internal')
    expect(document.body.textContent).not.toContain('SQL')
  })

  it('rechecks /me on window focus and handles a session closed in another tab', async () => {
    let currentReads = 0
    const fetcher = vi.fn<typeof fetch>().mockImplementation((url) => {
      if (url === '/api/v1/me') {
        return Promise.resolve(
          currentReads++ === 0
            ? jsonResponse(adminWithoutAreas)
            : problemResponse('auth_required', 401),
        )
      }
      return Promise.resolve(jsonResponse({ data: [], next_cursor: null }))
    })
    const { runtime } = mount('/users', fetcher)
    await screen.findByRole('heading', { name: 'Пользователи и роли' })
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await Promise.resolve()
    })
    await screen.findByRole('heading', {
      name: 'Сессия завершилась',
    })
    expect(
      fetcher.mock.calls.filter(([url]) => url === '/api/v1/me'),
    ).toHaveLength(2)
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('navigates to UI-02 after confirmed logout and clears the cache', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation((url) =>
        Promise.resolve(
          url === '/api/v1/me'
            ? jsonResponse(adminWithoutAreas)
            : url === '/api/v1/session/logout'
              ? new Response(null, { status: 204 })
              : jsonResponse({ data: [], next_cursor: null }),
        ),
      )
    const { runtime, router } = mount('/users', fetcher)
    await screen.findByRole('heading', { name: 'Пользователи и роли' })
    await act(async () => {
      await runtime.session.logout()
    })
    await screen.findByRole('heading', { name: 'Вход', level: 1 })
    expect(router.state.location.pathname).toBe(routePaths.login)
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('clears visible private data for 401 on another endpoint and does not restore it on Back', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation((url) => {
      if (url === '/api/v1/me') return Promise.resolve(jsonResponse(admin))
      if (url === '/api/v1/teams') return Promise.resolve(jsonResponse(teams))
      return Promise.resolve(problemResponse('auth_required', 401))
    })
    const runtime = createAppRuntime(fetcher)
    function PrivateProbe({ app }: { app: AppRuntime }) {
      const query = useQuery(listTeams(app.api))
      return (
        <section>
          <p>private:{query.data?.data[0]?.name}</p>
          <button
            onClick={() => {
              void app.queryClient
                .query(listServices(app.api))
                .catch(() => undefined)
            }}
          >
            Проверить сервисы
          </button>
        </section>
      )
    }
    const routes = createAppRoutes(runtime)
    const children = routes[0]?.children?.find((route) => !route.path)
      ?.children?.[0]?.children
    if (!children) throw new Error('Missing protected shell routes')
    children.push({
      path: '/private-probe',
      element: <PrivateProbe app={runtime} />,
    })
    const router = createMemoryRouter(routes, {
      initialEntries: ['/users', '/private-probe'],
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
    await screen.findByText('private:Платформа')
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сервисы' }))
    await screen.findByRole('heading', {
      name: 'Сессия завершилась',
    })
    expect(screen.queryByText('private:Платформа')).not.toBeInTheDocument()
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
    await act(async () => {
      await router.navigate(-1)
    })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(routePaths.sessionExpired)
    })
    expect(
      new URLSearchParams(router.state.location.search).get('return_to'),
    ).toBe('/users')
    expect(screen.queryByText('private:Платформа')).not.toBeInTheDocument()
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })
})

async function openWorkspaceScope() {
  fireEvent.click(
    await screen.findByRole('button', { name: /Область просмотра/ }),
  )
  return within(await screen.findByRole('dialog', { name: 'Выбор области' }))
}

async function openScopeOptions(control: HTMLElement) {
  await waitFor(() => {
    expect(control).toBeEnabled()
  })
  fireEvent.click(control)
  const panel = within(screen.getByRole('dialog', { name: 'Выбор области' }))
  return within(await panel.findByRole('listbox'))
}

async function chooseScopeOption(control: HTMLElement, name: string) {
  const options = await openScopeOptions(control)
  fireEvent.click(await options.findByRole('option', { name }))
}

describe('UI-01', () => {
  const scopedRoutes: [path: string, heading: string][] = [
    [routePaths.teamReport, 'Отчёт команды'],
    [routePaths.workflowSettings, 'Настройки процесса'],
  ]

  it.each(scopedRoutes)(
    'waits for projects before rejecting an unavailable project on %s',
    async (path, heading) => {
      let respond!: (response: Response) => void
      const pendingProjects = new Promise<Response>((resolve) => {
        respond = resolve
      })
      const requestProjects = vi.fn(() => pendingProjects)
      const differentProject = {
        ...project,
        id: '0193a5b0-4444-7000-8000-000000000002',
      }
      mount(
        `${path}?team_id=${team.id}&project_id=${differentProject.id}`,
        mockApi(
          {
            ...admin,
            areas: { ...admin.areas, projects: [project, differentProject] },
          },
          teams.data,
          requestProjects,
        ),
      )

      await waitFor(() => {
        expect(requestProjects).toHaveBeenCalled()
      })
      expect(
        await screen.findByRole('region', { name: 'Загрузка' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('heading', { name: heading, level: 1 }),
      ).toBeNull()
      respond(jsonResponse(projects))

      expect(
        await screen.findByRole('heading', {
          name: 'Объект или область недоступны',
          level: 1,
        }),
      ).toBeVisible()
      expect(
        screen.queryByRole('heading', { name: heading, level: 1 }),
      ).toBeNull()
    },
  )

  it.each(scopedRoutes)(
    'opens %s only after retrying a failed project request',
    async (path, heading) => {
      const requestProjects = vi
        .fn(() => Promise.resolve(jsonResponse(projects)))
        .mockResolvedValueOnce(problemResponse('internal_error', 500))
      mount(
        `${path}?team_id=${team.id}&project_id=${project.id}`,
        mockApi(admin, teams.data, requestProjects),
      )

      await screen.findByText('Не удалось загрузить проекты')
      expect(
        screen.queryByRole('heading', { name: heading, level: 1 }),
      ).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))

      expect(
        await screen.findByRole('heading', { name: heading, level: 1 }),
      ).toBeVisible()
      expect(requestProjects).toHaveBeenCalledTimes(2)
      const scope = await openWorkspaceScope()
      expect(scope.getByRole('combobox', { name: 'Проект' })).toHaveTextContent(
        project.name,
      )
    },
  )

  it('shows the team report and hides process settings for report.read alone', async () => {
    mount(`/?team_id=${team.id}`, mockApi())
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Отчёт команды' }),
      ).toHaveAttribute('href', `/reports/team?team_id=${team.id}`)
    })
    expect(
      screen.queryByRole('link', { name: 'Настройки процесса' }),
    ).toBeNull()
    expect(screen.queryByRole('link', { name: 'Целевые сроки' })).toBeNull()
  })

  it('hides process settings after switching to a read-only team', async () => {
    mount(
      `/?team_id=${team.id}`,
      mockApi(scopedProcessOwner, [team, secondTeam]),
    )
    expect(
      await screen.findByRole('link', { name: 'Настройки процесса' }),
    ).toHaveAttribute('href', `/settings/process?team_id=${team.id}`)
    expect(screen.getByRole('link', { name: 'Целевые сроки' })).toHaveAttribute(
      'href',
      `/settings/targets?team_id=${team.id}`,
    )
    const scope = await openWorkspaceScope()
    await chooseScopeOption(
      scope.getByRole('combobox', { name: 'Команда' }),
      secondTeam.name,
    )
    fireEvent.click(scope.getByRole('button', { name: 'Закрыть' }))
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Отчёт команды' }),
      ).toHaveAttribute('href', `/reports/team?team_id=${secondTeam.id}`)
    })
    expect(
      screen.queryByRole('link', { name: 'Настройки процесса' }),
    ).toBeNull()
    expect(screen.queryByRole('link', { name: 'Целевые сроки' })).toBeNull()
  })

  it.each([
    [routePaths.workflowSettings, 'Настройки процесса'],
    [routePaths.targetSettings, 'Целевые сроки'],
  ])(
    'blocks %s for a team where the user only reads reports',
    async (path, heading) => {
      mount(
        `${path}?team_id=${secondTeam.id}`,
        mockApi(scopedProcessOwner, [team, secondTeam]),
      )
      expect(
        await screen.findByRole('heading', {
          name: 'Объект или область недоступны',
        }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: heading })).toBeNull()
    },
  )

  it.each([
    ['/settings/process', 'process.manage'],
    ['/settings/targets', 'process.manage'],
    ['/reports/team', 'report.read'],
    ['/reports/revisions/r1/metrics/T08', 'report.read'],
    ['/reports/revisions/r1/metrics/T08/points/2026-10-01', 'report.read'],
    ['/reports/saved-views/view-1', 'report.read'],
  ])('blocks a deep link to %s without %s', async (path, action) => {
    mount(
      `${path}?team_id=${team.id}`,
      mockApi({
        ...admin,
        actions: admin.actions.filter((entry) => entry !== action),
      }),
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeInTheDocument()
  })

  it('shows only implemented pages allowed by actions and blocks forbidden deep links', async () => {
    const { router } = mount(
      '/',
      mockApi({
        ...currentUser,
        actions: [...currentUser.actions, 'installation.read', 'org.manage'],
      }),
    )
    await screen.findByRole('heading', { name: 'Обзор', level: 1 })
    expect(screen.getByRole('link', { name: 'К содержимому' })).toHaveAttribute(
      'href',
      '#main-content',
    )
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content')
    expect(screen.getByRole('link', { name: 'Обзор' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      screen.getByRole('link', { name: 'Диагностика установки' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Структура' })).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Структура организации' }),
    ).toBeNull()
    expect(
      screen.queryByRole('link', { name: 'Пользователи и роли' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Задачи и история' }),
    ).toHaveAttribute('href', '/tasks')
    await act(async () => {
      await router.navigate('/users/123')
    })
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
  })

  it('restores a team and project from the address and requests projects for that team', async () => {
    const fetcher = mockApi()
    mount(`/?team_id=${team.id}&project_id=${project.id}`, fetcher)
    await openWorkspaceScope()
    await waitFor(() => {
      expect(
        screen.getByRole('combobox', { name: 'Команда' }),
      ).toHaveTextContent(team.name)
      expect(
        screen.getByRole('combobox', { name: 'Проект' }),
      ).toHaveTextContent(project.name)
    })
    expect(fetcher).toHaveBeenCalledWith(
      `/api/v1/projects?team_id=${team.id}`,
      expect.objectContaining({ method: 'GET' }),
    )
    for (const [label, selected] of [
      ['Команда', team.name],
      ['Проект', project.name],
    ] as const) {
      const field = screen.getByRole('combobox', { name: label })
      const options = await openScopeOptions(field)
      expect(options.getByRole('option', { name: selected })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      fireEvent.click(field)
      await waitFor(() => {
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      })
    }
  })

  it('waits for the explicit project before opening overview data in its team', async () => {
    const pending = deferred<Response>()
    const fetcher = mockApi(currentUser, teams.data, () => pending.promise)
    function agingRequests() {
      return fetcher.mock.calls.flatMap(([input]) =>
        typeof input === 'string' && input.includes('work_aging')
          ? [input]
          : [],
      )
    }
    mount(
      `/?team_id=${team.id}&project_id=${project.id}#project-task-aging`,
      fetcher,
    )
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith(
        `/api/v1/projects?team_id=${team.id}`,
        expect.objectContaining({ method: 'GET' }),
      )
    })
    expect(
      screen.queryByRole('heading', { name: 'Какие задачи застряли и где?' }),
    ).toBeNull()
    expect(agingRequests()).toHaveLength(0)

    await act(async () => {
      pending.resolve(jsonResponse(projects))
      await pending.promise
    })
    await screen.findByRole('heading', { name: 'Какие задачи застряли и где?' })
    await waitFor(() => {
      const request = agingRequests()[0]
      if (!request) throw new Error('Expected the scoped aging request')
      const query = new URL(request, 'https://craftpulse.test').searchParams
      expect(query.get('team_id')).toBe(team.id)
      expect(query.get('project_id')).toBe(project.id)
    })
  })

  it('preserves view and period but drops the previous project, revision and object on scope change', async () => {
    const { router } = mount(
      `/users/123?team_id=${team.id}&project_id=${project.id}&view=overview&from=2026-10-01&revision_id=r1#form`,
      mockApi(
        {
          ...admin,
          areas: { ...admin.areas, teams: [team, secondTeam] },
        },
        [team, secondTeam],
      ),
    )
    const scope = await openWorkspaceScope()
    const teamSelect = scope.getByRole('combobox', { name: 'Команда' })
    await waitFor(() => {
      expect(teamSelect).toHaveTextContent(team.name)
    })
    await chooseScopeOption(teamSelect, secondTeam.name)
    expect(router.state.location.pathname).toBe('/users')
    expect(router.state.location.hash).toBe('')
    expect(
      Object.fromEntries(new URLSearchParams(router.state.location.search)),
    ).toEqual({
      team_id: secondTeam.id,
      view: 'overview',
      from: '2026-10-01',
    })
    expect(
      await screen.findByText(
        'Несовместимые параметры сброшены при смене области.',
      ),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(scope.getByRole('combobox', { name: 'Проект' })).toBeDisabled()
    })
  })

  it('filters allowed services, preserves a service in compatible links, and restores it on Back and reload', async () => {
    const secondService = {
      ...service,
      id: '0193a5b0-6666-7000-8000-000000000002',
      name: 'Search',
    }
    const reader = {
      ...currentUser,
      actions: [...currentUser.actions, 'docs.read', 'findings.read'],
      areas: { ...currentUser.areas, services: [service, secondService] },
    }
    const { router, dispose } = mount('/?period=week', mockApi(reader))
    const shell = () =>
      within(screen.getByRole('group', { name: 'Выбор области' }))
    await openWorkspaceScope()
    const picker = await screen.findByRole('combobox', { name: 'Сервис' })
    fireEvent.click(picker)
    const search = await screen.findByPlaceholderText('Найти сервис')
    expect(await screen.findByText('Billing')).toBeVisible()
    expect(screen.getByText('Search')).toBeVisible()
    fireEvent.change(search, { target: { value: 'ear' } })
    await waitFor(() => {
      expect(screen.queryByText('Billing')).not.toBeInTheDocument()
    })
    fireEvent.click(screen.getByText('Search'))
    const expected = '/?period=week&service_id=' + secondService.id
    await waitFor(() => {
      expect(
        router.state.location.pathname + router.state.location.search,
      ).toBe(expected)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    const engineering = within(
      screen.getByRole('group', { name: 'Инженерный контроль' }),
    )
    expect(
      await engineering.findByRole('link', { name: 'Документация' }),
    ).toHaveAttribute(
      'href',
      '/documentation/services/' + secondService.id + '?period=week',
    )
    expect(engineering.getByRole('link', { name: 'Находки' })).toHaveAttribute(
      'href',
      '/findings?period=week&service_id=' + secondService.id,
    )
    await openWorkspaceScope()
    await chooseScopeOption(
      shell().getByRole('combobox', { name: 'Проект' }),
      project.name,
    )
    await waitFor(() => {
      expect(router.state.location.search).toBe(
        '?period=week&project_id=' + project.id,
      )
    })
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }))
    expect(
      await screen.findByText(
        'Несовместимые параметры сброшены при смене области.',
      ),
    ).toBeVisible()
    await act(() => router.navigate(-1))
    await openWorkspaceScope()
    expect(shell().getByRole('combobox', { name: 'Сервис' })).toHaveTextContent(
      'Search',
    )
    dispose()
    mount(expected, mockApi(reader))
    await openWorkspaceScope()
    expect(
      await screen.findByRole('combobox', { name: 'Сервис' }),
    ).toHaveTextContent('Search')
  })

  it('uses the last accessible area on an unqualified start and changes only view', async () => {
    localStorage.setItem(
      `craftpulse.scope.${currentUser.organization.id}.${currentUser.user.id}`,
      `team_id=${team.id}&project_id=${project.id}`,
    )
    const { router } = mount('/', mockApi())
    await waitFor(() => {
      expect(router.state.location.search).toContain('project_id=' + project.id)
    })
    await openWorkspaceScope()
    await waitFor(() => {
      expect(
        screen.getByRole('combobox', { name: 'Проект' }),
      ).toHaveTextContent(project.name)
    })
    await chooseScopeOption(
      screen.getByRole('combobox', { name: 'Вид панели' }),
      'Задачи и история',
    )
    expect(
      Object.fromEntries(new URLSearchParams(router.state.location.search)),
    ).toEqual({
      team_id: team.id,
      project_id: project.id,
      view: 'tasks',
    })
  })

  it.each([
    [`/tasks?team_id=${secondTeam.id}`, secondTeam.id],
    [`/tasks?team_id=${team.id}&project_id=foreign-project`, 'foreign-project'],
    ['/checks/profile/foreign-project', 'foreign-project'],
  ])('rejects the area in %s before querying its data', async (path, id) => {
    const fetcher = mockApi(
      {
        ...currentUser,
        actions: [...currentUser.actions, 'check_profiles.manage'],
      },
      [team, secondTeam],
    )
    const { router } = mount(path, fetcher)
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
    expect(screen.getByRole('main').outerHTML).not.toContain(id)
    expect(screen.queryByText(secondTeam.name)).not.toBeInTheDocument()
    await waitFor(() => {
      expect(fetcher.mock.calls.map(([input]) => input)).toEqual([
        '/api/v1/me',
        '/api/v1/me/source-links',
      ])
    })
    const back = screen.getByRole('button', { name: 'К обзору' })
    back.focus()
    expect(back).toHaveFocus()
    fireEvent.click(back, { detail: 0 })
    expect(
      await screen.findByRole('heading', { name: 'Обзор', level: 1 }),
    ).toBeVisible()
    expect(router.state.location.pathname).toBe('/')
  })

  it('hides an open task while rechecking it after a role change', async () => {
    let user: CurrentUserResponse = admin
    const nextUser = { ...admin, roles: currentUser.roles }
    const denied = deferred<Response>()
    const recheckTask = vi.fn(() => denied.promise)
    const fetcher = mockApi(admin)
    const { runtime } = mount(
      taskAnalysisLinks.taskDetail(taskId, { project_id: project.id }),
      (input, init) => {
        if (input === '/api/v1/me') return Promise.resolve(jsonResponse(user))
        if (user === nextUser && input === `/api/v1/tasks/${taskId}`) {
          return recheckTask()
        }
        return fetcher(input, init)
      },
    )
    await screen.findByRole('heading', { name: taskTitle })
    user = nextUser

    await act(async () => {
      await runtime.queryClient.refetchQueries({ queryKey: ['session'] })
    })

    await waitFor(() => {
      expect(recheckTask).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('heading', { name: taskTitle })).toBeNull()
    denied.resolve(problemResponse('not_found', 404))
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
    expect(runtime.session.getSnapshot()).toBe('authenticated')
  })

  it('reloads the area lists when another organization replaces the session', async () => {
    const nextUser = {
      ...currentUser,
      areas: { teams: [secondTeam], projects: [], services: [] },
      organization: {
        ...currentUser.organization,
        id: '0193a5b0-3333-7000-8000-000000000003',
        name: 'Другая организация',
        slug: 'another-org',
      },
    }
    const initialApi = mockApi()
    const nextApi = mockApi(nextUser, [secondTeam])
    let fetcher = initialApi
    const { runtime } = mount(`/?team_id=${team.id}`, (input, init) =>
      fetcher(input, init),
    )
    await openWorkspaceScope()
    const initialOptions = await openScopeOptions(
      screen.getByRole('combobox', { name: 'Команда' }),
    )
    expect(
      await initialOptions.findByRole('option', { name: team.name }),
    ).toBeVisible()
    fetcher = nextApi
    await act(async () => {
      await runtime.queryClient.refetchQueries({ queryKey: ['session'] })
    })
    const backToOverview = await screen.findByRole('button', {
      name: 'К обзору',
    })
    expect(screen.queryByRole('option', { name: team.name })).toBeNull()
    fireEvent.click(backToOverview, {
      detail: 0,
    })
    await openWorkspaceScope()
    const nextOptions = await openScopeOptions(
      screen.getByRole('combobox', { name: 'Команда' }),
    )
    expect(
      await nextOptions.findByRole('option', { name: secondTeam.name }),
    ).toBeVisible()
    expect(nextOptions.queryByRole('option', { name: team.name })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Проект' })).toBeDisabled()
    expect(
      nextApi.mock.calls.some(
        ([input]) =>
          typeof input === 'string' && input.startsWith('/api/v1/projects'),
      ),
    ).toBe(false)
  })

  it('requests only the session for a user without areas', async () => {
    const fetcher = mockApi({
      ...currentUser,
      areas: { teams: [], projects: [], services: [] },
    })
    mount('/', fetcher)
    expect(
      await screen.findByRole('heading', { name: 'Нет доступной области' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Область просмотра/ }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Аккаунт' }))
    const account = within(
      await screen.findByRole('dialog', { name: 'Аккаунт' }),
    )
    expect(account.getByText(currentUser.organization.name)).toBeInTheDocument()
    expect(
      account.getByRole('link', { name: 'Способы входа' }),
    ).toHaveAttribute('href', '/account/security')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('clears server data on logout and keeps it hidden on Back', async () => {
    const fetcher = mockApi(admin)
    const { runtime, router } = mount('/', fetcher, '/users')
    await screen.findByRole('heading', { name: 'Обзор', level: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Аккаунт' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Выход' }))
    await screen.findByRole('heading', { name: 'Вход', level: 1 })
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/session/logout',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
    await act(async () => {
      await router.navigate(-1)
    })
    expect(
      await screen.findByRole('heading', { name: 'Вход', level: 1 }),
    ).toBeInTheDocument()
    expect(screen.queryByText(admin.organization.name)).not.toBeInTheDocument()
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0)
  })
})

describe('task analysis routes', () => {
  const taskReader = { ...currentUser, actions: ['session.read', 'tasks.read'] }
  const mrReader = { ...currentUser, actions: ['session.read', 'mr.read'] }
  const scope = { project_id: project.id }

  it.each([
    [
      taskAnalysisLinks.taskList({
        team_id: team.id,
        status_meaning: 'wait',
        sort: '-age',
      }),
      'Задачи',
      taskReader,
    ],
    [
      taskAnalysisLinks.taskList({ ...scope, over_target: false }),
      'Задачи',
      taskReader,
    ],
    [taskAnalysisLinks.taskDetail(taskId, scope), taskTitle, taskReader],
    [
      taskAnalysisLinks.projectTimeline({
        ...scope,
        date: '2026-10-02',
        actor_kind: 'bot',
        object_kind: 'task',
      }),
      'Таймлайн проекта',
      taskReader,
    ],
    [
      taskAnalysisLinks.projectTimeline({
        ...scope,
        from: '2026-10-02T00:00:00Z',
        to: '2026-10-03T00:00:00Z',
      }),
      'Таймлайн проекта',
      taskReader,
    ],
    [
      taskAnalysisLinks.mergeRequestQueue({
        ...scope,
        review_wait: 'no_reviewer',
      }),
      'MR и CI',
      mrReader,
    ],
  ] as const)(
    'opens %s directly and with a fresh router at the same browser URL',
    async (path, heading, user) => {
      const original = window.location.href
      window.history.replaceState(null, '', path)
      cleanups.push(() => {
        window.history.replaceState(null, '', original)
      })
      for (let load = 0; load < 2; load += 1) {
        const runtime = createAppRuntime(mockApi(user))
        const router = createBrowserRouter(createAppRoutes(runtime))
        const { dispose } = renderRouter(router, runtime)
        expect(
          await screen.findByRole('heading', { name: heading, level: 1 }),
        ).toBeVisible()
        expect(screen.getByRole('main')).toContainElement(
          screen.getByRole('heading', { name: heading, level: 1 }),
        )
        expect(window.location.pathname + window.location.search).toBe(path)
        cleanups.splice(cleanups.lastIndexOf(dispose), 1)
        dispose()
      }
    },
  )

  it('allows the task section and hides MR and CI for a tasks-only reader', async () => {
    mount(`/tasks?project_id=${project.id}`, mockApi(taskReader))
    expect(
      await screen.findByRole('link', { name: 'Задачи и история' }),
    ).toHaveAttribute('href', `/tasks?project_id=${project.id}`)
    expect(
      screen.getByRole('link', { name: 'Таймлайн проекта' }),
    ).toHaveAttribute('href', `/timeline?project_id=${project.id}`)
    expect(
      screen.queryByRole('link', { name: 'MR и CI' }),
    ).not.toBeInTheDocument()
  })

  it('allows MR and CI and hides the task section for an MR-only reader', async () => {
    mount(`/merge-requests?project_id=${project.id}`, mockApi(mrReader))
    expect(await screen.findByRole('link', { name: 'MR и CI' })).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'Задачи и история' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Таймлайн проекта' }),
    ).not.toBeInTheDocument()
  })

  it('rejects a direct queue link for a tasks-only reader', async () => {
    mount(`/merge-requests?project_id=${project.id}`, mockApi(taskReader))
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
  })

  it('preserves the timeline date and drops filters and cursor when switching projects', async () => {
    const second = { ...project, id: 'second-project', name: 'Второй проект' }
    const path = taskAnalysisLinks.projectTimeline({
      ...scope,
      date: '2026-10-02',
      actor_kind: 'bot',
      cursor: 'page-2',
    })
    const { router } = mount(
      path,
      mockApi({
        ...taskReader,
        areas: { ...taskReader.areas, projects: [project, second] },
      }),
    )
    await screen.findByRole('heading', { name: 'Таймлайн проекта' })
    const scopePicker = await openWorkspaceScope()
    await chooseScopeOption(
      scopePicker.getByRole('combobox', { name: 'Проект' }),
      second.name,
    )
    expect(
      await screen.findByText(
        'Несовместимые параметры сброшены при смене области.',
      ),
    ).toBeVisible()
    expect(router.state.location.pathname).toBe('/timeline')
    expect([...new URLSearchParams(router.state.location.search)]).toEqual([
      ['date', '2026-10-02'],
      ['project_id', second.id],
    ])
  })
})

const summaryMr = '0193a5b0-b0b0-7000-8000-000000000001'
const summaryURL = `/merge-requests/${summaryMr}/summary?revision_no=3`
const summaryFixture = {
  id: '0193a5b0-d0d0-7000-8000-000000000003',
  merge_request_id: summaryMr,
  revision_no: 3,
  head_sha: 'a'.repeat(40),
  base_sha: null,
  built_at: null,
  status: 'superseded',
  pipeline_state: 'complete',
  stale_reason: null,
  access_limited: true,
  access_notes: [],
  redactions: [],
  publication: {
    status: 'failed',
    error_code: 'write_permission_missing',
    published_at: null,
    external_id: null,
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
  items: [
    {
      item_no: 1,
      item_kind: 'accepted',
      finding_id: '0193a5b0-e2e2-7000-8000-000000000002',
      rule_id: 'rule-1',
      severity: 'high',
      location: null,
      rank: null,
    },
  ],
  not_evaluated: [],
} satisfies components['schemas']['MergeRequestSummary']

function mockTechnicalApi(action: string, additionalActions: string[] = []) {
  const fallback = mockApi({
    ...currentUser,
    areas: { ...currentUser.areas, services: [service] },
    actions: ['session.read', action, ...additionalActions],
  })
  return vi.fn<typeof fetch>().mockImplementation((input, init) => {
    if (input === '/api/v1' + summaryURL)
      return Promise.resolve(jsonResponse(summaryFixture))
    if (input === '/api/v1/pipelines/pipeline-1')
      return Promise.resolve(jsonResponse({ ...noReports, id: 'pipeline-1' }))
    if (input === '/api/v1/pipelines/pipeline-1/attempts?limit=100')
      return Promise.resolve(jsonResponse(emptyAttempts))
    if (typeof input === 'string' && input.split('?')[0] === '/api/v1/findings')
      return Promise.resolve(
        jsonResponse({
          data: [],
          next_cursor: null,
          access_limited: false,
          access_notes: [],
        }),
      )
    if (input === '/api/v1/findings/' + anchorDetail.id)
      return Promise.resolve(jsonResponse(anchorDetail))
    if (input === `/api/v1/services/${service.id}/documents`)
      return Promise.resolve(jsonResponse(emptyCorpus))
    if (input === `/api/v1/services/${service.id}/documentation-roots`)
      return Promise.resolve(jsonResponse({ data: [] }, 200, { ETag: '"0"' }))
    if (input === '/api/v1/findings/finding-1')
      return Promise.resolve(jsonResponse({ ...secretDetail, id: 'finding-1' }))
    return fallback(input, init)
  })
}

describe('technical screen routes', () => {
  it.each([
    [summaryURL + '&org_slug=example', 'Сводка MR, ревизия 3', 'mr.read'],
    [
      '/components/component-1/comparison?base_sha=aaaa&head_sha=bbbb&analysis_kind=code',
      'Сравнение результатов проверок',
      'findings.read',
    ],
    ['/pipelines/pipeline-1', 'Сборка CI', 'ci.read'],
    [
      '/pipelines/pipeline-1/jobs/test%3A%20matrix%2Flinux',
      'Попытки задания CI',
      'ci.read',
    ],
    [
      `/findings?project_id=${project.id}&finding_kind=security&state=open&severity=high&cursor=next%2B1`,
      'Находки кода и безопасности',
      'findings.read',
    ],
    ['/findings/finding-1', 'Карточка находки', 'findings.read'],
    [
      '/findings/finding-1/exception',
      'Оформить исключение',
      'exceptions.manage',
    ],
    [
      '/exceptions/exception-1/extend',
      'Продлить исключение',
      'exceptions.manage',
    ],
    [
      '/exceptions?state=pending&component_id=component-1',
      'История исключений',
      'findings.read',
    ],
    [
      '/exceptions/exception-1?state=pending&component_id=component-1',
      'История исключений',
      'findings.read',
    ],
    [
      '/components/overview/component-1',
      'Технический обзор компонента',
      'findings.read',
    ],
    [
      `/checks/profile/${project.id}`,
      'Матрица проверок',
      'check_profiles.manage',
    ],
    [`/checks/baselines/${project.id}`, 'Базовые линии', 'ci.read'],
    [
      `/checks/setup/${project.id}?ci_system=gitlab_ci`,
      'Запуск проверок',
      'check_profiles.manage',
    ],
    [`/documentation/roots/${service.id}`, 'Корни документации', 'docs.read'],
    [
      `/documentation/services/${service.id}`,
      'Документация сервиса',
      'docs.read',
    ],
    [
      `/documentation/findings/${anchorDetail.id}?service_id=${service.id}`,
      'Нарушение документации',
      'findings.read',
    ],
  ])(
    'opens %s directly and after loading the URL again',
    async (path, heading, action) => {
      const original = window.location.href
      window.history.replaceState(null, '', path)
      cleanups.push(() => {
        window.history.replaceState(null, '', original)
      })

      for (let load = 0; load < 2; load += 1) {
        const additionalActions = path.startsWith('/documentation/findings/')
          ? ['docs.read']
          : []
        const runtime = createAppRuntime(
          mockTechnicalApi(action, additionalActions),
        )
        const router = createBrowserRouter(createAppRoutes(runtime))
        const { dispose } = renderRouter(router, runtime)
        expect(
          await screen.findByRole('heading', { name: heading, level: 1 }),
        ).toBeVisible()
        expect(window.location.pathname + window.location.search).toBe(path)
        cleanups.splice(cleanups.lastIndexOf(dispose), 1)
        dispose()
      }
    },
  )

  it('opens the exact revision from an MR comment and shows the publication refusal', async () => {
    mount(summaryURL + '&org_slug=example', mockTechnicalApi('mr.read'))
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 3' }),
    ).toBeVisible()
    expect(
      screen.getByText('Нет права записи, сводка доступна только на сайте.'),
    ).toBeVisible()
    expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
    expect(screen.getByText('Принята', { exact: false })).toBeVisible()
    expect(screen.getByText(/не измерено/iu)).toBeVisible()
  })

  it('rejects a different head when the requested revision is already cached', async () => {
    const mismatchedURL = summaryURL + '&head_sha=' + 'b'.repeat(40)
    const fallback = mockTechnicalApi('mr.read')
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation((input, init) =>
        input === '/api/v1' + mismatchedURL
          ? Promise.resolve(jsonResponse(summaryFixture))
          : fallback(input, init),
      )
    const { router } = mount(summaryURL, fetcher)
    const heading = { name: 'Сводка MR, ревизия 3' }
    expect(await screen.findByRole('heading', heading)).toBeVisible()

    await act(() => router.navigate(mismatchedURL))
    expect(
      await screen.findByText('Не удалось загрузить сводку MR'),
    ).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1' + mismatchedURL,
      expect.objectContaining({ method: 'GET' }),
    )
    expect(screen.queryByRole('heading', heading)).not.toBeInTheDocument()
  })

  const links = [
    ['Находки', '/findings', 'Находки кода и безопасности', 'findings.read'],
    [
      'Технический обзор компонента',
      '/components/overview',
      'Технический обзор компонента',
      'findings.read',
    ],
    [
      'Документация',
      '/documentation/services',
      'Документация сервиса',
      'docs.read',
    ],
    [
      'Матрица проверок',
      '/checks/profile',
      'Матрица проверок',
      'check_profiles.manage',
    ],
    [
      'Запуск проверок',
      '/checks/setup',
      'Запуск проверок',
      'check_profiles.manage',
    ],
  ] as const

  it.each(links)(
    'permits navigation to %s with the required action',
    async (label, path, heading, action) => {
      mount('/', mockTechnicalApi(action))
      const link = await screen.findByRole('link', { name: label })
      expect(link).toHaveAttribute('href', path)
      link.focus()
      expect(link).toHaveFocus()
      fireEvent.click(link)
      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeVisible()
      expect(link).toBeVisible()
      expect(screen.getByRole('link', { name: label })).toHaveAttribute(
        'aria-current',
        'page',
      )
      for (const [otherLabel, , , otherAction] of links) {
        if (otherAction !== action)
          expect(
            screen.queryByRole('link', { name: otherLabel }),
          ).not.toBeInTheDocument()
      }
    },
  )

  it.each(links)(
    'blocks the direct link for %s without the required action',
    async (label, path) => {
      mount(path, mockApi(currentUser))
      expect(
        await screen.findByRole('heading', {
          name: 'Объект или область недоступны',
        }),
      ).toBeVisible()
      expect(
        screen.queryByRole('link', { name: label }),
      ).not.toBeInTheDocument()
    },
  )
})

const withoutSettingsActions = {
  ...currentUser,
  actions: [],
  areas: { teams: [], projects: [], services: [] },
}
const settingsAdmin = {
  ...withoutSettingsActions,
  actions: [
    'connections.manage',
    'imports.create',
    'sync.read',
    'receipts.read',
    'accounts.manage',
  ],
}
const importer = {
  ...withoutSettingsActions,
  actions: ['imports.create', 'receipts.read'],
}

describe('administration routes', () => {
  it.each([
    ['/settings/connections', 'Подключения'],
    ['/settings/connections/new', 'Новое подключение'],
    [
      '/settings/connections/0193a5b0-5555-7000-8000-000000000001',
      'Настройки подключения',
    ],
    [
      `/settings/connections/${syncStatusExample.connection_id}/sync`,
      'Состояние сбора',
    ],
    ['/settings/ingest-conflicts?status=resolved', 'Конфликты приёма'],
    ['/settings/import?schema_id=tasks&schema_version=1', 'Импорт'],
    [
      `/settings/receipts?connection_id=${connectionExample.id}`,
      'Журнал приёма',
    ],
    [`/settings/receipts/${receiptExample.id}`, 'Квитанция приёма'],
    ['/settings/accounts', 'Учётные записи источников'],
  ])('opens %s directly and again in a fresh router', async (path, heading) => {
    const original = window.location.href
    window.history.replaceState(null, '', path)
    cleanups.push(() => {
      window.history.replaceState(null, '', original)
    })
    for (let load = 0; load < 2; load += 1) {
      const runtime = createAppRuntime(mockApi(settingsAdmin))
      const router = createBrowserRouter(createAppRoutes(runtime))
      const { dispose } = renderRouter(router, runtime)
      expect(
        await screen.findByRole('heading', { name: heading, level: 1 }),
      ).toBeVisible()
      expect(screen.getByRole('main')).toContainElement(
        screen.getByRole('heading', { name: heading, level: 1 }),
      )
      expect(window.location.pathname + window.location.search).toBe(path)
      cleanups.splice(cleanups.lastIndexOf(dispose), 1)
      dispose()
    }
  })

  it.each([
    `/settings/connections/${syncStatusExample.connection_id}/sync`,
    `/settings/receipts/${receiptExample.id}`,
  ])('links from %s to the organization conflicts', async (path) => {
    mount(path, mockApi(settingsAdmin))
    const link = await screen.findByRole('link', {
      name: 'Конфликты приёма организации',
    })
    expect(link).toHaveAttribute('href', '/settings/ingest-conflicts')
  })

  it('shows all five settings links to the administrator', async () => {
    mount('/settings/connections', mockApi(settingsAdmin))
    const settings = await screen.findByRole('group', { name: 'Организация' })
    expect(
      within(settings)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Подключения',
      'Учётные записи источников',
      'Импорт',
      'Журнал приёма',
      'Конфликты приёма',
    ])
  })

  it('returns from a receipt to the filtered journal through the breadcrumb', async () => {
    const { router } = mount('/settings/receipts', mockApi(settingsAdmin))
    const journalSearch = '?channel=import&cursor=preview-page-2'
    const journalState = { cursorHistory: [''] }
    await act(() =>
      router.navigate(`/settings/receipts/${receiptExample.id}`, {
        state: { journalSearch, journalState },
      }),
    )
    const trail = within(
      await screen.findByRole('navigation', { name: 'Хлебные крошки' }),
    )
    const parent = trail.getByRole('link', { name: 'Журнал приёма' })
    expect(parent).toHaveAttribute('href', '/settings/receipts' + journalSearch)
    expect(trail.getByText('Квитанция приёма')).toHaveAttribute(
      'aria-current',
      'page',
    )
    fireEvent.click(parent)
    expect(router.state.location.pathname).toBe('/settings/receipts')
    expect(router.state.location.search).toBe(journalSearch)
    expect(router.state.location.state).toEqual(journalState)
  })

  it('opens a receipt for an importer and shows only the import link', async () => {
    mount(`/settings/receipts/${receiptExample.id}`, mockApi(importer))
    expect(
      await screen.findByRole('heading', { name: 'Квитанция приёма' }),
    ).toBeVisible()
    const settings = screen.getByRole('group', { name: 'Организация' })
    expect(
      within(settings)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Импорт'])
    const trail = within(
      screen.getByRole('navigation', { name: 'Хлебные крошки' }),
    )
    expect(trail.queryByRole('link', { name: 'Журнал приёма' })).toBeNull()
    expect(trail.getByText('Квитанция приёма')).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it.each([
    ['/settings/receipts', importer],
    [`/settings/receipts/${receiptExample.id}`, withoutSettingsActions],
    ['/settings/connections/c1/sync', importer],
  ] as const)('denies %s without the required action', async (path, user) => {
    mount(path, mockApi(user))
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
  })
})

describe('MR summary and technical comparison', () => {
  type Schema = components['schemas']
  const mrPath = '/merge-requests/' + summaryMr
  const summaryPath = mrPath + '/summary'
  const head = 'a'.repeat(40)
  const base = 'b'.repeat(40)
  const findingId = '0193a5b0-e2e2-7000-8000-000000000001'
  const componentId = '0193a5b0-7777-7000-8000-000000000001'
  const source = 'https://gitlab.example/core/-/merge_requests/42'
  const finding = {
    id: findingId,
    finding_kind: 'code',
    rule_id: 'empty-handler',
    state: 'open',
    severity: { native: 'high', mapped: 'high', mapping_version: 1 },
    confidence: null,
    location: { path: 'src/handler.ts', line_start: 7, line_end: 7 },
    source_url: `https://gitlab.example/core/-/blob/${head}/src/handler.ts#L7`,
    package: null,
    component_id: componentId,
    first_seen_at: '2026-11-08T12:00:00Z',
    report: {
      id: '0193a5b0-d4d4-7000-8000-000000000003',
      producer: 'example',
      producer_version: '1.0',
      rules_version: null,
      db_version: null,
      sha: head,
      completeness: 'complete',
    },
    evidence: {},
    external_triage: [],
    exceptions: [],
    actions: [],
    redactions: [],
  } satisfies Schema['FindingDetail']
  const row = {
    item_no: 1,
    item_kind: 'new',
    analysis_kind: 'code',
    mode: 'import',
    component_id: componentId,
    finding_id: findingId,
    rule_id: finding.rule_id,
    severity: 'high',
    location: finding.location,
    rank: 1,
  } satisfies Schema['SummaryItem']
  const readySummary: Schema['MergeRequestSummary'] = {
    ...summaryFixture,
    id: '0193a5b0-d0d0-7000-8000-000000000003',
    base_sha: base,
    head_sha: head,
    status: 'ready',
    pipeline_state: 'complete',
    built_at: '2026-11-08T12:01:00Z',
    items: [row],
    access_limited: false,
    access_notes: [],
    redactions: [],
  }
  const mr = {
    id: summaryMr,
    iid: 42,
    title: 'Валидация отчётов',
    state: 'open',
    draft: false,
    area: {
      id: project.id,
      kind: 'repository',
      display_name: 'core',
      connection_id: null,
    },
    author: { account_id: null, kind: 'human', display_name: null },
    head_sha: head,
    base_sha: base,
    opened_at: '2026-11-08T10:00:00Z',
    ready_at: null,
    review_wait: null,
    source_url: source,
  } satisfies Schema['MergeRequest']
  const comparison = {
    comparable: true,
    incomparable_reasons: [],
    base: { sha: base, report_id: '0193a5b0-d4d4-7000-8000-000000000001' },
    head: { sha: head, report_id: finding.report.id },
    factors: [
      {
        factor: 'code_changed',
        new_count: 1,
        resolved_count: 0,
        finding_ids: [findingId],
      },
      {
        factor: 'db_changed',
        new_count: 0,
        resolved_count: 1,
        finding_ids: [],
      },
    ],
    access_limited: false,
    access_notes: [],
  } satisfies Schema['TechnicalComparison']

  function technicalApi(
    summary = readySummary,
    result: Schema['TechnicalComparison'] = comparison,
    additional?: (url: URL) => Response | undefined,
  ) {
    const fallback = mockApi({
      ...currentUser,
      actions: [
        'session.read',
        'profile.manage',
        'mr.read',
        'ci.read',
        'findings.read',
      ],
    })
    return vi.fn<typeof fetch>().mockImplementation((input, init) => {
      if (typeof input !== 'string') throw new Error('Expected a request URL')
      const url = new URL(input, 'https://craftpulse.test')
      const response = additional?.(url)
      if (response) return Promise.resolve(response)
      switch (url.pathname) {
        case '/api/v1' + summaryPath:
          return Promise.resolve(jsonResponse(summary))
        case '/api/v1' + mrPath:
          return Promise.resolve(jsonResponse(mr))
        case '/api/v1/findings/' + findingId:
          return Promise.resolve(jsonResponse(finding))
        case '/api/v1/technical-comparisons':
          expect(url.searchParams.get('base_sha')).toBe(base)
          expect(url.searchParams.get('head_sha')).toBe(head)
          expect(url.searchParams.get('component_id')).toBe(componentId)
          expect(url.searchParams.get('analysis_kind')).toBe('code')
          return Promise.resolve(jsonResponse(result))
        default:
          return fallback(input, init)
      }
    })
  }

  it('separates improvements, regressions and unverified checks on the exact head', async () => {
    const comparison = {
      analysis_kind: 'code',
      expected: 2,
      complete: 2,
      comparable: 2,
      introduced: 3,
      resolved: 5,
      persisting: 7,
      accepted: 1,
      reasons: [],
    } as const
    mount(
      summaryPath,
      technicalApi({
        ...readySummary,
        review_impact: [
          { ...comparison, reasons: [] },
          {
            ...comparison,
            analysis_kind: 'docs',
            expected: 1,
            complete: 1,
            comparable: 0,
            introduced: 0,
            resolved: 0,
            persisting: 0,
            accepted: 0,
            reasons: ['base_scan_missing'],
          },
        ],
      }),
    )
    expect(await screen.findByText('Новых находок · 3')).toBeVisible()
    expect(screen.getByText('Устранено · 5')).toBeVisible()
    expect(screen.getByText('Сопоставлено 2 из 3')).toBeVisible()
    expect(screen.getByText('Было 12 → стало 10')).toBeVisible()
    expect(screen.getByText(/нет проверки базового коммита/u)).toBeVisible()
  })

  it.each([
    'Причины изменения результата',
    'Причины изменения · ' + finding.rule_id,
  ])(
    'открывает сравнение по ссылке «%s» без запроса карточки находки',
    async (name) => {
      const fetcher = technicalApi()
      const { router } = mount(summaryPath, fetcher)
      fireEvent.click(await screen.findByRole('link', { name }), { detail: 0 })
      expect(
        await screen.findByRole('heading', { name: 'Факторы изменения' }),
      ).toBeVisible()
      expect(router.state.location.pathname).toBe(
        '/components/' + componentId + '/comparison',
      )
      expect(
        fetcher.mock.calls.some(
          ([input]) =>
            typeof input === 'string' && input.includes('/api/v1/findings/'),
        ),
      ).toBe(false)
    },
  )

  it('подставляет компонент из карточки для старой сводки без component_id', async () => {
    const legacyRow: Schema['SummaryItem'] = { ...row }
    delete legacyRow.component_id
    const fetcher = technicalApi({ ...readySummary, items: [legacyRow] })
    mount(summaryPath, fetcher)
    fireEvent.click(
      await screen.findByRole('link', { name: 'Причины изменения результата' }),
      { detail: 0 },
    )
    expect(
      await screen.findByRole('heading', { name: 'Факторы изменения' }),
    ).toBeVisible()
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/findings/' + findingId,
      expect.anything(),
    )
  })

  it.each(['с базой', 'без базы'])(
    'переходит из сводки %s к находке и причинам, восстанавливая фокус и прокрутку',
    async (mode) => {
      const hasBase = mode === 'с базой'
      const { router } = mount(
        summaryPath + '?revision_no=3&org_slug=example',
        technicalApi({
          ...readySummary,
          base_sha: hasBase ? base : null,
          items: hasBase
            ? [row]
            : [{ ...row, item_kind: 'newly_observed', rank: null }],
        }),
      )
      const link = await screen.findByRole('link', { name: finding.rule_id })
      screen.getByRole('main').scrollTop = 430
      if (hasBase) {
        expect(
          screen.getByRole('heading', { name: 'Приоритетные находки' }),
        ).toBeVisible()
      } else {
        expect(screen.getByText('Сопоставимой базы нет')).toBeVisible()
        expect(
          screen.getByRole('heading', {
            name: 'Впервые замечено без сравнения',
          }),
        ).toBeVisible()
        expect(
          screen.queryByRole('heading', { name: 'Новые находки' }),
        ).toBeNull()
        expect(
          screen.queryByRole('heading', { name: 'Устранённые находки' }),
        ).toBeNull()
      }
      link.focus()
      expect(link).toHaveFocus()
      fireEvent.click(link, { detail: 0 })
      expect(
        await screen.findByText('Уровень инструмента: Высокий,'),
      ).toBeVisible()
      expect(
        await screen.findByRole('link', { name: 'src/handler.ts:7' }),
      ).toHaveAttribute(
        'href',
        `https://gitlab.example/core/-/blob/${head}/src/handler.ts#L7`,
      )
      expect(screen.getByRole('link', { name: 'Сводка MR' })).toHaveAttribute(
        'href',
        `${summaryPath}?org_slug=example&revision_no=3&head_sha=${head}`,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Назад' }), {
        detail: 0,
      })
      const restored = await screen.findByRole('link', {
        name: finding.rule_id,
      })
      await waitFor(() => {
        expect(restored).toBeVisible()
        expect(screen.getByRole('main').scrollTop).toBe(430)
      })
      expect(router.state.location.search).toBe(
        '?revision_no=3&org_slug=example',
      )

      const comparisonLink = screen.getByRole('link', {
        name: 'Причины изменения результата',
      })
      comparisonLink.focus()
      expect(comparisonLink).toHaveFocus()
      fireEvent.click(comparisonLink, { detail: 0 })
      if (!hasBase) {
        const baseField = await screen.findByRole('textbox', {
          name: 'SHA базы',
        })
        expect(baseField).toHaveValue('')
        expect(
          screen.queryByRole('heading', { name: 'Факторы изменения' }),
        ).toBeNull()
        fireEvent.change(baseField, { target: { value: base } })
        fireEvent.click(screen.getByRole('button', { name: 'Сравнить' }), {
          detail: 0,
        })
      }
      const factors = await screen.findByRole('table', {
        name: 'Факторы изменения',
      })
      expect(
        within(factors).getByRole('rowheader', {
          name: 'Изменилась база уязвимостей',
        }),
      ).toBeVisible()
      const factorLink = within(factors).getByRole('link', {
        name: 'Находка ' + findingId,
      })
      factorLink.focus()
      expect(factorLink).toHaveFocus()
      fireEvent.click(factorLink, { detail: 0 })
      expect(
        await screen.findByText('Уровень инструмента: Высокий,'),
      ).toBeVisible()
      await act(() => router.navigate(-1))
      const restoredFactor = await screen.findByRole('link', {
        name: 'Находка ' + findingId,
      })
      await waitFor(() => {
        expect(restoredFactor).toBeVisible()
      })
    },
  )

  it('выделяет пять новых находок по rank и сохраняет наблюдения из несопоставимых областей', async () => {
    const ranks = [5, 1, 4, 2, 3, null]
    mount(
      summaryPath,
      technicalApi({
        ...readySummary,
        items: [
          ...ranks.map((rank, index) => ({
            ...row,
            item_no: index + 1,
            finding_id: '0193a5b0-e2e2-7000-8000-00000000001' + String(index),
            rule_id: 'rule-' + String(index + 1),
            rank,
          })),
          {
            ...row,
            item_no: 7,
            item_kind: 'newly_observed',
            rule_id: 'first-seen',
            rank: null,
          },
        ],
      }),
    )
    const priority = await screen.findByRole('list', {
      name: 'Приоритетные находки',
    })
    const links = within(priority).getAllByRole('link', { name: /^rule-/u })
    expect(links.map(({ textContent }) => textContent)).toEqual([
      'rule-2',
      'rule-4',
      'rule-5',
      'rule-3',
      'rule-1',
    ])
    expect(screen.getByRole('link', { name: 'rule-6' })).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Впервые замечено без сравнения' }),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'first-seen' })).toBeVisible()
  })

  it('переходит с устаревшей ревизии на актуальный head, сохраняя последний хороший результат отдельно', async () => {
    const previousHead = 'c'.repeat(40)
    const lastGoodDate = '2026-11-08T11:45:00Z'
    const stale: Schema['MergeRequestSummary'] = {
      ...readySummary,
      status: 'stale',
      stale_reason: 'new_head',
      head_sha: previousHead,
      last_good: { revision_no: 2, head_sha: base, built_at: lastGoodDate },
    }
    const fetcher = technicalApi(stale, comparison, (url) => {
      if (url.pathname !== '/api/v1' + summaryPath) return undefined
      if (url.searchParams.get('head_sha') === head)
        return jsonResponse({ ...readySummary, revision_no: 4 })
      if (url.searchParams.get('revision_no') === '2')
        return jsonResponse({ ...readySummary, revision_no: 2, head_sha: base })
      return undefined
    })
    mount(summaryPath + '?revision_no=3', fetcher)
    expect(await screen.findByText('Историческая сводка')).toBeVisible()
    expect(screen.getByTitle(previousHead)).not.toBeVisible()
    expect(screen.getByText(lastGoodDate)).toHaveAttribute(
      'datetime',
      lastGoodDate,
    )
    expect(
      await screen.findByRole('link', { name: 'Открыть MR в источнике' }),
    ).toHaveAttribute('href', source)
    const fresh = screen.getByRole('link', {
      name: 'Открыть актуальную сводку',
    })
    expect(fresh).toHaveAttribute('href', summaryPath + '?head_sha=' + head)
    fireEvent.click(fresh)
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 4' }),
    ).toBeVisible()
    fireEvent.click(
      screen.getByText('Технические сведения', { selector: 'summary' }),
    )
    const revision = screen.getByRole('textbox', { name: 'Номер ревизии' })
    fireEvent.change(revision, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Открыть ревизию' }))
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 2' }),
    ).toBeVisible()
    expect(screen.getAllByTitle(base)).toHaveLength(2)
  })

  it('не выдаёт завершённый CI без матрицы за полный набор отчётов', async () => {
    const absent = {
      ...summaryFixture.coverage_changed_lines,
      state: 'NOT_APPLICABLE' as const,
      reason_code: 'expected_reports_missing',
    }
    mount(
      summaryPath,
      technicalApi({
        ...readySummary,
        ci: {
          pipeline_id: project.id,
          attempts: 1,
          retried_jobs: 0,
          outcome: 'success',
        },
        expected: { missing_checks: absent, missing_reports: absent },
      }),
    )
    expect(
      await screen.findByText(
        'Есть данные CI. Список ожидаемых отчётов не задан.',
      ),
    ).toBeVisible()
    expect(screen.queryByText('Получены все отчёты')).not.toBeInTheDocument()
  })

  it.each([
    [0, false, 'Полных отчётов · 4 из 4'],
    [1, false, 'Полных отчётов · 3 из 4'],
    [2, true, 'Полных отчётов по доступным проверкам · 2 из 4'],
  ] as const)(
    'показывает полноту матрицы для %i пропусков',
    async (missing, limited, text) => {
      const metric = {
        ...summaryFixture.coverage_changed_lines,
        state: 'ASSESSED' as const,
        reason_code: null,
        unit: 'ratio',
        numerator: missing,
        denominator: 4,
        value: missing / 4,
      }
      mount(
        summaryPath,
        technicalApi({
          ...readySummary,
          pipeline_state: missing ? 'reports_missing' : 'complete',
          access_limited: limited,
          expected: { missing_checks: metric, missing_reports: metric },
        }),
      )
      expect(await screen.findByText(text)).toBeVisible()
    },
  )

  it('не подтверждает полноту старой сводки без метрики отчётов', async () => {
    mount(summaryPath, technicalApi())
    expect(
      await screen.findByText('Нет данных о полноте отчётов'),
    ).toBeVisible()
  })

  it('различает недостающие отчёты, причину непроверенной области и отказ в публикации', async () => {
    mount(
      summaryPath,
      technicalApi({
        ...readySummary,
        pipeline_state: 'reports_missing',
        not_evaluated: [
          { analysis_kind: 'coverage', reason_code: 'report_missing' },
        ],
      }),
    )
    expect(await screen.findByText('Отчёты не получены')).toBeVisible()
    expect(screen.getByText('Отчёт отсутствует')).toBeVisible()
    expect(screen.getByText('Данные о тестах недоступны.')).toBeVisible()
    expect(screen.getByText(/не измерено/iu)).toBeVisible()
    expect(
      screen.getByText('Нет права записи, сводка доступна только на сайте.'),
    ).toBeVisible()
  })

  it.each(['NOT_APPLICABLE', 'ASSESSED'] as const)(
    'не показывает процент покрытия без знаменателя при %s',
    async (state) => {
      mount(
        summaryPath,
        technicalApi({
          ...readySummary,
          coverage_changed_lines: {
            ...readySummary.coverage_changed_lines,
            state,
            value: state === 'ASSESSED' ? 0.9 : null,
            reason_code:
              state === 'NOT_APPLICABLE' ? 'no_executable_units' : null,
          },
        }),
      )
      const heading = await screen.findByRole('heading', {
        name: 'Покрытие изменённых строк',
      })
      expect(heading.nextElementSibling).not.toHaveTextContent('%')
      expect(heading.nextElementSibling).toHaveTextContent(
        state === 'NOT_APPLICABLE'
          ? 'Неприменимо'
          : 'Знаменатель отсутствует или равен нулю',
      )
    },
  )

  it.each([true, false])(
    'показывает тесты точного CI при совпадении SHA %s',
    async (sameSHA) => {
      const id = '0193a5b0-c0c0-7000-8000-000000000001'
      const run = '/api/v1/pipelines/' + id
      const fetcher = technicalApi(
        {
          ...readySummary,
          items: [{ ...row, severity: 'error' }],
          ci: {
            pipeline_id: id,
            outcome: 'success',
            attempts: 2,
            retried_jobs: 0,
          },
        },
        comparison,
        ({ pathname }) =>
          pathname === run
            ? jsonResponse({
                ...noReports,
                id,
                sha: sameSHA ? head : base,
                reports: [{ analysis_kind: 'junit', state: 'received' }],
                tests: {
                  state: 'ASSESSED',
                  passed: 3,
                  failed: 0,
                  error: 0,
                  skipped: 0,
                },
              } satisfies Schema['Pipeline'])
            : undefined,
      )
      mount(summaryPath, fetcher)
      expect(
        await screen.findByText(/Уровень анализатора · Ошибка/u),
      ).toBeVisible()
      if (sameSHA) {
        expect(
          await screen.findByRole('heading', { name: 'Тесты связанного CI' }),
        ).toBeVisible()
        expect(screen.getByText('Прошли').nextElementSibling).toHaveTextContent(
          '3',
        )
        expect(screen.getByText(/Не измерено/iu)).toBeVisible()
      } else {
        await waitFor(() => {
          expect(fetcher.mock.calls.some(([request]) => request === run)).toBe(
            true,
          )
        })
        expect(
          screen.queryByRole('heading', { name: 'Тесты связанного CI' }),
        ).not.toBeInTheDocument()
        expect(screen.getByText('Данные о тестах недоступны.')).toBeVisible()
      }
    },
  )

  it('показывает ограничение доступа к данным безопасности без пустых ссылок и количества закрытых строк', async () => {
    mount(
      summaryPath,
      technicalApi({
        ...readySummary,
        access_limited: true,
        access_notes: [{ code: 'restricted_by_access' }],
        redactions: ['items', 'not_evaluated'],
        items: [],
      }),
    )
    expect(await screen.findByText('Есть закрытые результаты.')).toBeVisible()
    expect(
      screen.getByText('Часть непроверенных областей скрыта.'),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: /Находка/u })).toBeNull()
    expect(
      screen.queryByRole('heading', { name: 'Приоритетные находки' }),
    ).toBeNull()
  })

  it('возвращает к той же ревизии сводки MR после привязки Jenkins', async () => {
    const connectionId = '0193a5b0-5555-7000-8000-000000000003'
    const summaryUrl = summaryPath + '?revision_no=3#checks'
    const fetcher = technicalApi(
      { ...readySummary, access_limited: true, ci: null },
      comparison,
      ({ pathname }) => {
        if (pathname === '/api/v1/me/source-links') {
          return jsonResponse({
            data: [
              {
                connection_id: connectionId,
                display_name: 'Jenkins',
                provider: 'jenkins',
                state: 'not_linked',
                linked_at: null,
              },
            ],
          })
        }
        if (
          pathname === `/api/v1/me/source-links/${connectionId}/authorization`
        ) {
          return new Response(null, { status: 204 })
        }
        return undefined
      },
    )
    const { router } = mount(summaryUrl, fetcher)
    fireEvent.click(
      await screen.findByRole('link', { name: 'Доступ к источникам' }),
    )
    expect(router.state.location.pathname).toBe(routePaths.sourceLinks)
    fireEvent.change(await screen.findByLabelText('Имя пользователя Jenkins'), {
      target: { value: 'alice' },
    })
    fireEvent.change(screen.getByLabelText('Личный API-токен Jenkins'), {
      target: { value: 'synthetic-api-token' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить токен' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Повторить переход' }),
    )
    const { pathname, search, hash } = router.state.location
    expect(pathname + search + hash).toBe(summaryUrl)
    await waitFor(() => {
      expect(
        fetcher.mock.calls.filter(([input]) => {
          if (typeof input !== 'string') return false
          const url = new URL(input, window.location.origin)
          return (
            url.pathname === '/api/v1' + summaryPath &&
            url.searchParams.get('revision_no') === '3'
          )
        }),
      ).toHaveLength(2)
    })
  })

  it('возвращается из выбранной ревизии через pipeline в ту же строку очереди', async () => {
    vi.spyOn(window, 'scrollTo').mockReturnValue(undefined)
    const oldHead = 'c'.repeat(40)
    const older = { ...mr, head_sha: oldHead }
    const pipeline = { ...noReports, merge_request_id: summaryMr, sha: head }
    const pipelinePath = '/pipelines/' + pipeline.id
    const queue = taskAnalysisLinks.mergeRequestQueue({
      team_id: teams.data[0]?.id ?? '',
      project_id: project.id,
    })
    const fetcher = technicalApi(readySummary, comparison, (url) => {
      switch (url.pathname) {
        case '/api/v1/merge-requests':
          return jsonResponse({
            data:
              url.searchParams.get('review_wait') === 'no_reviewer'
                ? [older]
                : [],
            next_cursor: null,
            access_limited: false,
            access_notes: [],
          })
        case '/api/v1' + summaryPath:
          return url.searchParams.get('head_sha') === oldHead
            ? jsonResponse({
                ...readySummary,
                revision_no: 2,
                head_sha: oldHead,
                status: 'stale',
                stale_reason: 'new_head',
              })
            : jsonResponse({
                ...readySummary,
                ci: {
                  pipeline_id: pipeline.id,
                  outcome: 'success',
                  attempts: 0,
                  retried_jobs: 0,
                },
              })
        case '/api/v1' + pipelinePath:
          return jsonResponse(pipeline)
        case '/api/v1' + pipelinePath + '/attempts':
          return jsonResponse(emptyAttempts)
        default:
          return undefined
      }
    })
    const { router, dispose } = mount(queue, fetcher)
    const opener = await screen.findByRole('link', { name: /!42/ })
    fireEvent.click(opener)
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 2' }),
    ).toBeVisible()
    expect(
      new URLSearchParams(router.state.location.search).get('head_sha'),
    ).toBe(oldHead)
    fireEvent.click(
      await screen.findByRole('link', { name: 'Открыть актуальную сводку' }),
    )
    const pipelineLink = await screen.findByRole('link', {
      name: 'Открыть сборку',
    })
    const selectedSummary =
      router.state.location.pathname + router.state.location.search
    expect(
      new URLSearchParams(router.state.location.search).get('head_sha'),
    ).toBe(head)
    fireEvent.click(pipelineLink)
    fireEvent.click(
      await screen.findByText('Технические сведения', { selector: 'summary' }),
    )
    const fullSha = screen.getByText(head, { selector: 'code' })
    expect(fullSha).not.toBeVisible()
    fireEvent.click(
      screen.getByText('SHA ' + head.slice(0, 12), { selector: 'summary' }),
    )
    expect(fullSha).toBeVisible()
    expect(router.state.location.pathname).toBe(pipelinePath)
    expect(
      new URLSearchParams(router.state.location.search).get('project_id'),
    ).toBe(project.id)
    const directPipeline =
      router.state.location.pathname + router.state.location.search
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Открыть сборку' })).toBeVisible()
    })
    expect(router.state.location.pathname + router.state.location.search).toBe(
      selectedSummary,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /!42/ })).toBeVisible()
    })
    expect(router.state.location.pathname + router.state.location.search).toBe(
      queue,
    )

    dispose()
    mount(directPipeline, fetcher)
    const mrLink = await screen.findByRole('link', {
      name: '!42 · Валидация отчётов',
    })
    expect(
      new URL(
        mrLink.getAttribute('href') ?? '',
        'https://craftpulse.test',
      ).searchParams.get('head_sha'),
    ).toBe(head)
    fireEvent.click(mrLink)
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 3' }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: '!42 · Валидация отчётов' }),
      ).toBeVisible()
    })
  })

  it('обновляет сводку, сохраняя head и номер ревизии', async () => {
    const read = vi.fn(() =>
      jsonResponse({
        ...readySummary,
        status: 'pending',
        items: [],
        pipeline_state: 'pending',
      }),
    )
    let mrAccess = true
    const fetcher = technicalApi(
      readySummary,
      comparison,
      ({ pathname, searchParams }) => {
        if (pathname === '/api/v1' + mrPath && !mrAccess)
          return problemResponse('forbidden', 403)
        if (pathname !== '/api/v1' + summaryPath) return undefined
        expect(searchParams.get('head_sha')).toBe(head)
        expect(searchParams.get('revision_no')).toBe('3')
        return read()
      },
    )
    mount(summaryPath + '?revision_no=3&head_sha=' + head, fetcher)
    expect(
      await screen.findByRole('heading', { name: 'Сводка MR, ревизия 3' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('link', { name: finding.rule_id }),
    ).not.toBeInTheDocument()
    await screen.findByRole('link', { name: 'Открыть MR в источнике' })
    expect(
      screen.getByRole('link', { name: 'Открыть актуальную сводку' }),
    ).toHaveAttribute('href', summaryPath + '?head_sha=' + head)
    mrAccess = false
    read.mockReturnValue(jsonResponse(readySummary))
    const refresh = screen.getByRole('button', { name: /Обновить/ })
    refresh.focus()
    fireEvent.click(refresh)
    expect(
      await screen.findByRole('link', { name: finding.rule_id }),
    ).toBeVisible()
    await waitFor(() => {
      expect(
        screen.queryByRole('link', { name: 'Открыть MR в источнике' }),
      ).not.toBeInTheDocument()
    })
    expect(refresh).toHaveFocus()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('подтверждает смену исхода в пределах одного pipeline, задания и конфигурации', async () => {
    const pipelineId = '0193a5b0-c0c0-7000-8000-000000000001'
    const failed = {
      id: '0193a5b0-c1c1-7000-8000-000000000001',
      job_key: 'test',
      config_fingerprint: 'a'.repeat(64),
      attempt_no: 1,
      outcome: 'failed',
      native_status: 'failed',
      allow_failure: false,
      failure_kind: null,
      runner_class: null,
      started_at: null,
      finished_at: null,
      duration_seconds: null,
      source_url: null,
    } satisfies Schema['Attempt']
    const success = {
      ...failed,
      id: '0193a5b0-c1c1-7000-8000-000000000002',
      attempt_no: 2,
      outcome: 'success',
      native_status: 'success',
    } satisfies Schema['Attempt']
    const childFailure = {
      ...failed,
      id: '0193a5b0-c1c1-7000-8000-000000000003',
      pipeline_id: '0193a5b0-c0c0-7000-8000-000000000002',
    } satisfies Schema['Attempt']
    const attempts = '/api/v1/pipelines/' + pipelineId + '/attempts'
    const fetcher = technicalApi(
      {
        ...readySummary,
        ci: {
          pipeline_id: pipelineId,
          outcome: 'success',
          attempts: 4,
          retried_jobs: 1,
        },
      },
      comparison,
      (url) => {
        if (url.pathname !== attempts) return undefined
        const next = url.searchParams.has('cursor')
        return jsonResponse({
          // UUID pagination can put a successful attempt before its failed predecessor.
          data: next
            ? [failed]
            : [
                { ...success, config_fingerprint: 'b'.repeat(64) },
                childFailure,
                success,
              ],
          next_cursor: next ? null : 'next',
          usage_seconds: {
            ...readySummary.coverage_changed_lines,
            unit: 'seconds',
          },
        } satisfies Schema['AttemptPage'])
      },
    )
    mount(summaryPath, fetcher)
    const load = await screen.findByRole('button', {
      name: 'Загрузить ещё попытки',
    })
    await openRecords('Таблица попыток')
    expect(screen.queryByText('Сбой → успех после повтора')).toBeNull()
    fireEvent.click(load)
    expect(await screen.findByText('Сбой → успех после повтора')).toBeVisible()
    expect(screen.queryByText(/flaky/iu)).toBeNull()
  })

  it('показывает число попыток из ревизии в ссылке из комментария', async () => {
    const pipelineId = '0193a5b0-c0c0-7000-8000-000000000001'
    const attempts = vi.fn(() => problemResponse('forbidden', 403))
    const fetcher = technicalApi(
      {
        ...readySummary,
        ci: {
          pipeline_id: pipelineId,
          outcome: 'success',
          attempts: 2,
          retried_jobs: 1,
        },
      },
      comparison,
      (url) =>
        url.pathname === '/api/v1/pipelines/' + pipelineId + '/attempts'
          ? attempts()
          : undefined,
    )

    mount(summaryPath + '?revision_no=3&org_slug=demo', fetcher)
    expect(
      await screen.findByText(/Попыток 2, заданий с повтором 1/u),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Открыть сборку' })).toBeVisible()
    expect(attempts).not.toHaveBeenCalled()
  })

  it('показывает причины и стороны несопоставимого сравнения без числовой дельты', async () => {
    mount(
      `/components/${componentId}/comparison?base_sha=${base}&head_sha=${head}&analysis_kind=code`,
      technicalApi(readySummary, {
        ...comparison,
        comparable: false,
        base: { ...comparison.base, report_id: null },
        incomparable_reasons: ['base_scan_missing', 'rules_changed'],
        factors: [
          {
            factor: 'code_changed',
            finding_ids: [findingId],
            new_count: null,
            resolved_count: null,
          },
        ],
      }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Результаты несопоставимы' }),
    ).toBeVisible()
    expect(screen.getByText('Отсутствует отчёт для базового SHA')).toBeVisible()
    expect(
      screen.getByText('Изменились правила или база уязвимостей'),
    ).toBeVisible()
    expect(screen.getByTitle(base)).toBeVisible()
    expect(screen.getByText(finding.report.id)).toBeVisible()
    expect(screen.queryByText('Новые')).toBeNull()
    expect(screen.queryByText('Устранённые')).toBeNull()
  })
})

it('opens the visual trial only for this account, honours permissions and restores the original view', async () => {
  const api = mockApi()
  const path = '/?team_id=' + team.id + '&project_id=' + project.id
  const { router } = mount(path + '#visual', api)
  const key =
    'craftpulse.visual.' +
    currentUser.organization.id +
    '.' +
    currentUser.user.id
  try {
    expect(
      await screen.findByText('Канбан', {}, { timeout: 5000 }),
    ).toBeVisible()
    expect(sessionStorage.getItem(key)).toBe('visual')
    const details = screen.getByRole('heading', { name: 'Подробный обзор' })
    expect(
      screen.getByRole('heading', { name: 'Активность проекта' }),
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Состав работ' })).toBeVisible()
    expect(
      screen.queryByText('Тесты и покрытие за месяц'),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('К подробному обзору'))
    expect(details).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Дашборд' }))
    expect(
      screen.getByRole('heading', { name: 'Обзор', level: 1 }),
    ).toHaveFocus()
    expect(router.state.location.hash).toBe('#visual')
    expect(screen.queryByText('Сборки по неделям')).not.toBeInTheDocument()
    expect(screen.queryByText('Облачные проверки')).not.toBeInTheDocument()
    expect(
      api.mock.calls
        .map(([url]) => (typeof url === 'string' ? url : ''))
        .join(' '),
    ).not.toMatch(/baselines|check-execution|merge-requests|findings/u)
    fireEvent.click(screen.getByText('Канбан'))
    expect(await screen.findByText('Показать таблицу')).toBeVisible()
    fireEvent.click(screen.getByText('Старый вид'))
    expect(await screen.findByText('Новый вид')).toBeVisible()
    expect(sessionStorage.getItem(key)).toBe('classic')
    expect(router.state.location.search).toContain(project.id)
    expect(screen.queryByText('Показать таблицу')).not.toBeInTheDocument()
  } finally {
    sessionStorage.removeItem(key)
  }
})

it('opens the project dashboard by default and remembers an explicit classic view', async () => {
  const path = '/?team_id=' + team.id + '&project_id=' + project.id
  const key =
    'craftpulse.visual.' +
    currentUser.organization.id +
    '.' +
    currentUser.user.id
  const { dispose } = mount(path, mockApi())
  try {
    const title = await screen.findByRole('heading', {
      name: 'Обзор',
      level: 1,
    })
    const heading = title.closest('header')
    if (!heading) throw new Error('Missing page header')
    expect(
      heading.querySelector('.cp-page-heading__icon svg'),
    ).toBeInTheDocument()
    expect(heading).toHaveTextContent(project.name)
    expect(
      within(heading).getByRole('link', { name: 'Открыть сводку' }),
    ).toHaveAttribute('href', path + '#project-brief')
    expect(
      await screen.findByRole('heading', { name: 'Подробный обзор' }),
    ).toBeVisible()
    expect(sessionStorage.getItem(key)).toBeNull()
    fireEvent.click(screen.getByText('Старый вид'))
    expect(screen.queryByText('Подробный обзор')).toBeNull()
    dispose()
    mount(path, mockApi())
    expect(await screen.findByText('Новый вид')).toBeVisible()
    expect(screen.queryByText('Подробный обзор')).toBeNull()
  } finally {
    sessionStorage.removeItem(key)
  }
})
