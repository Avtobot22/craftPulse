import { openRecords } from '../../../test/open-records'
import { pasteCalendar } from '../../../test/paste-calendar'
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
import { RouterProvider } from 'react-router/dom'
import type { components } from '@/shared/api'
import {
  currentUser,
  jsonResponse,
  lateTimelineEvent,
  problemResponse,
  projects,
  teams,
} from '../../../test/fixtures'
import { v28Attempts, jobKey } from '../../../test/pipeline-fixtures'
import { chooseOption } from '../../../test/choose-option'
import {
  mrReference,
  pipelineReference,
  taskDetail,
  taskHistory,
  taskId,
  taskReference,
  taskTitle,
} from '../../../test/task-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
const [project] = projects.data
if (!project) throw new Error('Expected the project fixture')
const projectId = project.id
const projectTimeline = '/api/v1/projects/' + projectId + '/timeline'
const date = '2026-10-02'
const origin = '/timeline?project_id=' + projectId + '&date=' + date
const bounds = {
  connection_id: '0193a5b0-1111-7000-8000-000000000009',
  provider: 'gitlab',
  history_from: '2026-10-01T00:00:00Z',
  completeness: 'complete',
} satisfies NonNullable<Schema['TimelinePage']['sources']>[number]
const taskEvent = { ...lateTimelineEvent, object: taskReference }
const botEvent = {
  ...taskEvent,
  id: '0193a5b0-e1e1-7000-8000-000000000002',
  object: mrReference,
  event_kind: 'ready',
  event_time: '2026-10-02T10:00:00Z',
  observed_at: '2026-10-02T10:01:00Z',
  observed_via: 'webhook',
  late: false,
  actor: { kind: 'bot', display_name: 'Бот ревью', account_id: null },
} satisfies Schema['TimelineEvent']
const systemEvent = {
  ...botEvent,
  id: '0193a5b0-e1e1-7000-8000-000000000003',
  object: pipelineReference,
  event_time: '2026-10-02T08:00:00Z',
  event_kind: 'pipeline_started',
  actor: { kind: 'system', display_name: 'GitLab Runner', account_id: null },
} satisfies Schema['TimelineEvent']
const unknownEvent = {
  ...taskEvent,
  id: '0193a5b0-e1e1-7000-8000-000000000004',
  event_time: '2026-10-02T07:00:00Z',
  event_kind: 'comment',
  actor: { kind: 'unknown', display_name: null, account_id: null },
} satisfies Schema['TimelineEvent']
const events = [botEvent, taskEvent, systemEvent, unknownEvent]
const emptyPage: Schema['TimelinePage'] = {
  data: [],
  history_from: bounds.history_from,
  sources: [bounds],
  next_cursor: null,
  access_limited: false,
  access_notes: [],
}
const revisionId = '0193a5b0-e1e1-7000-8000-000000000009'
const revision: Schema['Revision'] = {
  id: revisionId,
  series_id: '0193a5b0-e1e1-7000-8000-000000000010',
  revision_no: 2,
  knowledge_seq: 4,
  status: 'superseded',
  as_of: '2026-10-03T00:00:00Z',
  timezone: 'UTC',
  published_at: '2026-10-03T00:05:00Z',
  superseded_at: '2026-10-08T00:05:00Z',
  loading: false,
  window: { from: '2026-10-01T00:00:00Z', to: '2026-10-03T00:00:00Z' },
  irreproducible_reason: null,
  definitions: [],
  inputs: [],
  source_watermarks: [],
}

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  localStorage.clear()
})

function mount(
  path = origin,
  respond: (query: URLSearchParams) => Response = (query) =>
    jsonResponse({
      ...emptyPage,
      data: events.filter(
        ({ actor, object }) =>
          (!query.has('actor_kind') ||
            query.get('actor_kind') === actor.kind) &&
          (!query.has('object_kind') ||
            query.get('object_kind') === object.kind),
      ),
    } satisfies Schema['TimelinePage']),
  ciRead = false,
  attempts?: () => Response,
) {
  const requests = vi.fn(respond)
  const runtime = createAppRuntime((input) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    if (attempts && url.pathname.endsWith('/attempts'))
      return Promise.resolve(attempts())
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(
          jsonResponse({
            ...currentUser,
            actions: [
              ...currentUser.actions,
              'tasks.read',
              'report.read',
              ...(ciRead ? ['ci.read' as const] : []),
            ],
            areas: { ...currentUser.areas, projects: projects.data },
          }),
        )
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case projectTimeline:
        return Promise.resolve(requests(url.searchParams))
      case '/api/v1/revisions/' + revisionId:
        return Promise.resolve(jsonResponse(revision))
      case '/api/v1/tasks/' + taskId:
        return Promise.resolve(jsonResponse(taskDetail))
      case '/api/v1/tasks/' + taskId + '/events':
        return Promise.resolve(jsonResponse(taskHistory))
      default:
        throw new Error('Unexpected request ' + url.pathname)
    }
  })
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: [path],
  })
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  disposers.push(() => {
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  })
  return { router, requests, queryClient: runtime.queryClient }
}

it('shows completed builds and a direct results link for the selected outcome', async () => {
  const completed = {
    ...systemEvent,
    event_kind: 'pipeline_finished',
    after_value: 'canceled',
  } satisfies Schema['TimelineEvent']
  const { router, requests } = mount(
    origin + '&pipeline_outcome=canceled',
    (query) =>
      jsonResponse({
        ...emptyPage,
        data: query.get('pipeline_outcome') === 'canceled' ? [completed] : [],
      }),
    true,
  )
  expect(
    await screen.findByRole('heading', { name: 'Завершённые сборки' }),
  ).toBeVisible()
  await openRecords('Список сборок')
  const list = within(
    screen.getByRole('list', { name: 'Сборки по времени завершения' }),
  )
  expect(list.getByRole('link', { name: /^Открыть сборку/u })).toHaveAttribute(
    'href',
    `/pipelines/${pipelineReference.id}?project_id=${projectId}`,
  )
  expect(list.getByText(/^Отменено/u)).toBeVisible()
  expect(list.queryByText('Запуск pipeline')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Вид объекта')).toHaveTextContent('Запуски CI')
  expect(Object.fromEntries(requests.mock.lastCall?.[0] ?? [])).toMatchObject({
    object_kind: 'pipeline',
    pipeline_outcome: 'canceled',
  })

  await chooseOption(
    screen.getByRole('combobox', { name: 'Исход сборки' }),
    'Пропущено',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  expect(
    await screen.findByText('Нет сборок с выбранным исходом за этот период'),
  ).toBeVisible()
  expect(
    new URLSearchParams(router.state.location.search).get('pipeline_outcome'),
  ).toBe('skipped')
})

it('оставляет исход сборки в основном ряду и отключает его для несовместимых объектов', async () => {
  const { requests } = mount()
  await screen.findByText('Бот ревью')
  const outcome = { name: 'Исход сборки' }
  const object = screen.getByRole('combobox', { name: 'Вид объекта' })
  const field = screen.getByRole('combobox', outcome)
  expect(field).toBeVisible()
  expect(field).toBeEnabled()
  expect(screen.queryByText('Исход сборки: Любой исход')).toBeNull()
  expect(screen.getByText('Событий за запрос: 25')).toBeVisible()
  await chooseOption(object, 'Запуски CI')
  expect(screen.getByRole('combobox', outcome)).toBe(field)
  expect(field).toBeEnabled()
  expect(screen.getByText('Событий за запрос: 25')).toBeVisible()
  await chooseOption(screen.getByRole('combobox', outcome), 'С ошибкой')
  fireEvent.click(
    screen.getByRole('button', { name: 'Показать дополнительные фильтры' }),
  )
  expect(screen.getAllByRole('combobox', outcome)).toHaveLength(1)
  fireEvent.click(
    screen.getByRole('button', { name: 'Скрыть дополнительные фильтры' }),
  )
  for (const kind of ['MR', 'Документы', 'Задачи']) {
    await chooseOption(object, kind)
    expect(screen.getByRole('combobox', outcome)).toBe(field)
    expect(field).toBeDisabled()
    expect(field).toHaveTextContent('Любой исход')
  }
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await waitFor(() => {
    expect(requests.mock.lastCall?.[0].get('object_kind')).toBe('task')
  })
  expect(requests.mock.lastCall?.[0].has('pipeline_outcome')).toBe(false)
})

it('applies the People and object filters through the URL and HTTP query', async () => {
  const { router, requests } = mount()
  await openRecords('Все события')
  expect(await screen.findByText('Бот ревью')).toBeVisible()
  expect(screen.getByText('Система')).toBeVisible()
  expect(screen.getByText('Вид участника неизвестен')).toBeVisible()

  await chooseOption(
    screen.getByRole('combobox', { name: 'Вид участника' }),
    'Люди',
  )
  await chooseOption(
    screen.getByRole('combobox', { name: 'Вид объекта' }),
    'Задачи',
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Показать дополнительные фильтры' }),
  )
  await chooseOption(
    screen.getByRole('combobox', { name: 'Событий за запрос' }),
    '50',
  )
  expect(screen.getByText('Бот ревью')).toBeVisible()
  fireEvent.click(
    screen.getByRole('button', { name: 'Скрыть дополнительные фильтры' }),
  )
  expect(screen.getByRole('combobox', { name: 'Вид участника' })).toBeVisible()
  const badgeGroup = { name: 'Выбранные дополнительные фильтры' }
  const pending = within(screen.getByRole('group', badgeGroup))
  expect(pending.queryByText(/Люди/u)).toBeNull()
  expect(pending.getByText('Событий за запрос: 50')).toBeVisible()
  expect(pending.queryByText(/Задачи/)).toBeNull()
  const toggle = screen.getByRole('button', {
    name: 'Показать дополнительные фильтры',
  })
  expect(toggle).toHaveTextContent(/^Дополнительные$/u)
  fireEvent.click(toggle)
  expect(screen.queryByRole('group', badgeGroup)).toBeNull()
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))

  fireEvent.click(await screen.findByText('Все события (1)'))
  await waitFor(() => {
    expect(requests.mock.lastCall?.[0].get('actor_kind')).toBe('human')
    const events = within(
      screen.getByRole('list', { name: 'События по времени' }),
    )
    expect(events.getByText('Человек')).toBeVisible()
    expect(events.queryByText('Бот')).not.toBeInTheDocument()
    expect(events.queryByText('Система')).not.toBeInTheDocument()
    expect(
      events.queryByText('Вид участника неизвестен'),
    ).not.toBeInTheDocument()
  })
  const search = new URLSearchParams(router.state.location.search)
  expect(search.get('actor_kind')).toBe('human')
  expect(search.get('object_kind')).toBe('task')
  expect(Object.fromEntries(requests.mock.lastCall?.[0] ?? [])).toMatchObject({
    actor_kind: 'human',
    object_kind: 'task',
    from: '2026-10-02T00:00:00.000Z',
    to: '2026-10-03T00:00:00.000Z',
  })
  const filters = within(screen.getByRole('group', badgeGroup))
  expect(search.get('limit')).toBe('50')
  expect(screen.queryByText('+2')).toBeNull()
  expect(filters.queryByText(/Люди/u)).toBeNull()
  expect(filters.getByText('Событий за запрос: 50')).toBeVisible()
  expect(filters.queryByText(/Задачи/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }))
  await screen.findByText('Бот ревью')
  await openRecords('Все события')
  expect(screen.getByText('Бот ревью')).toBeVisible()
  expect(new URLSearchParams(router.state.location.search).has('limit')).toBe(
    false,
  )
  const defaults = within(screen.getByRole('group', badgeGroup))
  expect(defaults.getByText('Событий за запрос: 25')).toBeVisible()
  expect(defaults.queryByText(/Исход сборки/u)).toBeNull()
  expect(defaults.queryByText('Событий за запрос: 50')).toBeNull()
})

it('keeps late and backfilled events at event time and links each object to its source', async () => {
  mount()
  await openRecords('Все события')
  const list = within(
    await screen.findByRole('list', { name: 'События по времени' }),
  )
  expect(
    list.getAllByRole('button').map((button) => button.textContent),
  ).toEqual([
    'Готов к ревью',
    'Изменение поля',
    'Запуск pipeline',
    'Комментарий',
  ])
  const item = list
    .getByRole('button', { name: 'Изменение поля' })
    .closest('li')
  if (!item) throw new Error('Expected an event list item')
  const row = within(item)
  expect(row.getByText('Получено с опозданием')).toBeVisible()
  expect(row.getByText('Загружено с историей')).toBeVisible()
  expect(row.getByText(/02\.10\.2026.*09:00:00 UTC$/)).toBeVisible()
  expect(row.getByText(/06\.10\.2026.*00:00:00 UTC$/)).toBeVisible()
  expect(
    row.getByRole('link', { name: 'Открыть в jira.example' }),
  ).toHaveAttribute('href', taskReference.source_url)
  expect(
    list
      .getAllByRole('link', { name: 'Открыть в gitlab.example' })
      .find((link) => link.getAttribute('href') === mrReference.source_url),
  ).toHaveAttribute('href', mrReference.source_url)
  expect(
    list
      .getAllByRole('link', { name: 'Открыть в gitlab.example' })
      .find(
        (link) => link.getAttribute('href') === pipelineReference.source_url,
      ),
  ).toHaveAttribute('href', pipelineReference.source_url)
})

it('names the source and its boundary for an older date, then shows a covered empty day', async () => {
  mount(origin.replace(date, '2026-09-01'), () => jsonResponse(emptyPage))
  expect(
    await screen.findByRole('status', {
      name: 'История за выбранный период не загружена',
    }),
  ).toBeVisible()
  const coverage = within(
    screen.getByRole('region', { name: 'История по источникам' }),
  )
  expect(coverage.getByText('GitLab')).toBeVisible()
  expect(coverage.getByText(/01\.10\.2026.*UTC$/)).toBeVisible()
  expect(
    screen.queryByText('Нет событий за выбранный период'),
  ).not.toBeInTheDocument()

  pasteCalendar(screen.getByLabelText(/^Дата$/u), '02.10.2026')
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  expect(
    await screen.findByRole('status', {
      name: 'Нет событий за выбранный период',
    }),
  ).toBeVisible()
})

it('discloses the field, before and after values, actor, clocks and observation method', async () => {
  mount()
  await openRecords('Все события')
  const opener = await screen.findByRole('button', { name: 'Изменение поля' })
  expect(opener).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(opener)
  expect(opener).toHaveAttribute('aria-expanded', 'true')
  const details = within(
    screen.getByRole('region', { name: 'Подробности события' }),
  )
  for (const value of [
    'status',
    'Open',
    'In Progress',
    'Анна Смирнова',
    'Загрузка истории',
  ]) {
    expect(details.getByText(value)).toBeVisible()
  }
  expect(details.getByText(/02\.10\.2026.*09:00:00 UTC$/)).toBeVisible()
  expect(details.getByText(/06\.10\.2026.*00:00:00 UTC$/)).toBeVisible()
  expect(
    details.getByRole('link', { name: 'Открыть в jira.example' }),
  ).toHaveAttribute('href', taskReference.source_url)
})

it.each(['link', 'history', 'cold-cache'] as const)(
  'returns by %s to the focused event on an appended page',
  async (way) => {
    const path = origin + '&actor_kind=human&object_kind=task'
    const { router, queryClient } = mount(path, (query) => {
      const cursor = query.get('cursor') ?? ''
      switch (cursor) {
        case 'oldest':
          return jsonResponse({ ...emptyPage, data: [taskEvent] })
        case 'older':
          return jsonResponse({
            ...emptyPage,
            data: [
              {
                ...taskEvent,
                id: systemEvent.id,
                event_kind: 'link_change',
                event_time: '2026-10-02T10:00:00Z',
              },
            ],
            next_cursor: 'oldest',
          })
        default:
          return jsonResponse({
            ...emptyPage,
            data: [
              {
                ...taskEvent,
                id: botEvent.id,
                event_kind: 'comment',
                event_time: '2026-10-02T11:00:00Z',
              },
            ],
            next_cursor: 'older',
          })
      }
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Ещё' }))
    await screen.findByRole('button', { name: 'Изменение связи' })
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }))
    const opener = await screen.findByRole('button', { name: 'Изменение поля' })
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(
      screen.getByRole('link', { name: 'Открыть карточку задачи' }),
    )
    expect(
      await screen.findByRole('heading', { name: taskTitle, level: 1 }),
    ).toBeVisible()
    if (way === 'cold-cache') {
      queryClient.removeQueries({ queryKey: ['projects', 'timeline-pages'] })
    }
    if (way === 'link')
      fireEvent.click(screen.getByRole('link', { name: 'Назад' }))
    else await act(() => router.navigate(-1))

    const restored = await screen.findByRole('button', {
      name: 'Изменение поля',
    })
    expect(restored).toBeVisible()
    expect(restored).toHaveAttribute('aria-expanded', 'true')
    expect(router.state.location.pathname + router.state.location.search).toBe(
      path,
    )
  },
)

it('links a marker at an interval boundary to the filtered events and keeps the selected revision', async () => {
  mount(origin + '&revision_id=' + revisionId + '&limit=50', () =>
    jsonResponse({ ...emptyPage, data: [systemEvent], next_cursor: 'more' }),
  )
  const plot = within(
    await screen.findByRole('figure', { name: 'Активность по времени' }),
  )
  const lane = within(plot.getByRole('list', { name: 'Сборки CI' }))
  const marker = lane.getByRole('link')
  const url = new URL(
    marker.getAttribute('href') ?? '',
    'https://craftpulse.test',
  )
  expect(Object.fromEntries(url.searchParams)).toEqual({
    project_id: projectId,
    limit: '50',
    revision_id: revisionId,
    object_kind: 'pipeline',
    from: '2026-10-02T08:00:00.000Z',
    to: '2026-10-02T12:00:00.000Z',
  })
  expect(url.hash).toBe('#timeline-results')
  expect(lane.getAllByText('—')).toHaveLength(5)
  expect(lane.queryByText('0')).toBeNull()
})

it('requests a historical revision and labels the knowledge cut with its date', async () => {
  const { requests } = mount(origin + '&revision_id=' + revisionId, () =>
    jsonResponse({
      ...emptyPage,
      data: [taskEvent],
    } satisfies Schema['TimelinePage']),
  )
  expect(await screen.findByText('Срез знания по ревизии')).toBeVisible()
  expect(await screen.findByText(/03\.10\.2026.*UTC$/)).toBeVisible()
  expect(requests.mock.lastCall?.[0].get('revision_id')).toBe(revisionId)
})

it('keeps visible rows during a cursor retry and marks limited access without a hidden total', async () => {
  let failed = false
  mount(origin, (query) => {
    if (!query.has('cursor'))
      return jsonResponse({
        ...emptyPage,
        data: [botEvent],
        next_cursor: 'older',
        access_limited: true,
      } satisfies Schema['TimelinePage'])
    if (!failed) {
      failed = true
      return problemResponse('internal_error', 500)
    }
    return jsonResponse({
      ...emptyPage,
      data: [taskEvent],
    } satisfies Schema['TimelinePage'])
  })
  await openRecords('Все события')
  fireEvent.click(await screen.findByRole('button', { name: 'Ещё' }))
  expect(
    await screen.findByText('Не удалось загрузить следующие события'),
  ).toBeVisible()
  expect(screen.getByText('Бот ревью')).toBeVisible()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
  expect(await screen.findByText('Получено: 2')).toBeVisible()
})

it('validates the URL date and sends UTC instants for an explicitly chosen interval', async () => {
  const { router, requests } = mount(origin.replace(date, '2026-02-30'), () =>
    jsonResponse(emptyPage),
  )
  expect(await screen.findByText('Укажите существующую дату.')).toBeVisible()
  expect(requests).not.toHaveBeenCalled()
  await chooseOption(
    screen.getByRole('combobox', { name: 'Период' }),
    'Интервал',
  )
  pasteCalendar(
    screen.getByLabelText('Дата и время'),
    '02.10.2026 09:00 — 02.10.2026 10:00',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await waitFor(() => {
    expect(requests).toHaveBeenCalledTimes(1)
  })
  const search = new URLSearchParams(router.state.location.search)
  expect(search.has('date')).toBe(false)
  expect(search.get('from')).toBe('2026-10-02T09:00:00.000Z')
  expect(requests.mock.lastCall?.[0].get('to')).toBe('2026-10-02T10:00:00.000Z')
})

it('hides the already loaded events when the project access is revoked', async () => {
  mount(origin, (query) =>
    query.has('cursor')
      ? problemResponse('forbidden', 403)
      : jsonResponse({
          ...emptyPage,
          data: [botEvent],
          next_cursor: 'older',
        } satisfies Schema['TimelinePage']),
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Ещё' }))
  expect(
    await screen.findByRole('heading', {
      name: 'Объект или область недоступны',
    }),
  ).toBeVisible()
  expect(screen.queryByText('Бот ревью')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('region', { name: 'История по источникам' }),
  ).not.toBeInTheDocument()
})

it('returns from daily to the original timeline after changing filters', async () => {
  const path = origin + '&actor_kind=human&object_kind=task'
  const { router } = mount(path)
  fireEvent.click(
    await screen.findByRole('link', { name: 'Что обсудить на дейли' }),
  )
  const nav = within(
    await screen.findByRole('navigation', { name: 'Режим таймлайна' }),
  )
  await nav.findByRole('button', { name: 'Назад' })
  await chooseOption(
    screen.getByRole('combobox', { name: 'Вид объекта' }),
    'MR',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await waitFor(() => {
    expect(router.state.location.search).toContain('object_kind=merge_request')
  })
  fireEvent.click(nav.getByRole('button', { name: 'Назад' }))
  await waitFor(() => {
    const { pathname, search } = router.state.location
    expect(pathname + search).toBe(path)
  })
})

it('clears the daily return when the timeline is reopened from the sidebar', async () => {
  const { router } = mount()
  fireEvent.click(
    await screen.findByRole('link', { name: 'Что обсудить на дейли' }),
  )
  expect(await screen.findByRole('button', { name: 'Назад' })).toBeVisible()
  const key = router.state.location.key
  const sidebar = within(
    screen.getByRole('navigation', { name: 'Основная навигация' }),
  )
  fireEvent.click(sidebar.getByRole('link', { name: 'Таймлайн проекта' }))
  await waitFor(() => {
    expect(router.state.location.key).not.toBe(key)
    expect(screen.queryByText('Назад')).not.toBeInTheDocument()
  })
})

it('keeps the mode switch without a Back action on a direct daily URL', async () => {
  mount(origin + '&daily=true')
  const nav = within(
    await screen.findByRole('navigation', { name: 'Режим таймлайна' }),
  )
  expect(nav.queryByText('Назад')).not.toBeInTheDocument()
  expect(
    nav.getByRole('link', { name: 'Все события периода' }),
  ).toHaveAttribute('href', origin)
})

it('opens the selected daily change and preserves the day when returning to the full timeline', async () => {
  const { router } = mount(origin, (query) =>
    jsonResponse({
      ...emptyPage,
      data: query.get('daily') === 'true' ? [taskEvent] : [],
    }),
  )
  fireEvent.click(
    await screen.findByRole('link', { name: 'Что обсудить на дейли' }),
  )
  const list = await screen.findByRole('list', {
    name: 'Изменения для обсуждения',
  })
  expect(list).toHaveTextContent(taskReference.display_key)
  fireEvent.click(within(list).getByRole('button', { name: 'Открыть событие' }))
  expect(
    within(list).getByRole('link', { name: 'Открыть карточку задачи' }),
  ).toHaveAttribute('href', expect.stringContaining(taskId))
  fireEvent.click(screen.getByRole('link', { name: 'Все события периода' }))
  await waitFor(() => {
    expect(router.state.location.search).not.toContain('daily=')
  })
  expect(router.state.location.search).toContain('date=' + date)
})

it('reopens additional filters for an invalid revision without requesting results', async () => {
  const { requests } = mount()
  await screen.findByText('Бот ревью')
  const count = requests.mock.calls.length
  const toggle = screen.getByRole('button', {
    name: 'Показать дополнительные фильтры',
  })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(toggle)
  const input = screen.getByLabelText('Ревизия (UUID)')
  fireEvent.change(input, { target: { value: 'oops' } })
  fireEvent.click(toggle)
  expect(input).not.toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  expect(input).toBeVisible()
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Укажите UUID ревизии.')).toBeVisible()
  expect(requests).toHaveBeenCalledTimes(count)
})

it('uses the account time zone for the visible chart and the requested interval', async () => {
  localStorage.setItem(
    'craftpulse.workspace-preferences.' +
      JSON.stringify([currentUser.user.id, currentUser.organization.id]),
    JSON.stringify({
      version: 1,
      onboardingDone: true,
      timeZone: 'Europe/Moscow',
      hiddenSections: [],
      preset: 'original',
      menuPreset: 'original',
    }),
  )
  const { requests } = mount()
  const plot = await screen.findByRole('figure', {
    name: 'Активность по времени',
  })
  expect(plot.querySelector('time')).toHaveTextContent(/02\.10\.2026.*00:00/)
  expect(requests.mock.lastCall?.[0].get('from')).toBe(
    '2026-10-01T21:00:00.000Z',
  )
  await chooseOption(
    screen.getByRole('combobox', { name: 'Период' }),
    'Интервал',
  )
  pasteCalendar(
    screen.getByLabelText('Дата и время'),
    '02.10.2026 09:00 — 02.10.2026 10:00',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
  await waitFor(() => {
    expect(requests.mock.lastCall?.[0].get('from')).toBe(
      '2026-10-02T06:00:00.000Z',
    )
  })
  const range = screen.getByLabelText<HTMLInputElement>('Дата и время')
  expect(range.value.replace(/[\u2066-\u2069]/gu, '')).toBe(
    '02.10.2026 09:00 — 02.10.2026 10:00',
  )
})

const dailyFailures = ['07:58:31', '07:57:12', '07:56:07'].map(
  (time, index) => ({
    ...systemEvent,
    id: systemEvent.id.slice(0, -1) + String(index),
    object: {
      ...pipelineReference,
      id: pipelineReference.id.slice(0, -1) + String(index),
      display_key: '#' + String(index + 1),
    },
    event_kind: 'pipeline_finished' as const,
    event_time: date + 'T' + time + 'Z',
    field: null,
    before_value: null,
    after_value: 'failed',
  }),
)

it('собирает три сбоя в одну тему дейли, сохраняет фильтры и подробности без доступа к CI', async () => {
  const data = dailyFailures
  mount(origin + '&daily=true#visual', () =>
    jsonResponse({ ...emptyPage, data } satisfies Schema['TimelinePage']),
  )
  expect(
    await screen.findByRole('heading', { name: 'Сборки с ошибкой' }),
  ).toBeVisible()
  expect(screen.getByText(/2 мин 24 с/u)).toBeVisible()
  expect(screen.getByText(/Кто разберёт сбой/u)).toBeVisible()
  expect(screen.queryByText(/Открыть сборку/u)).toBeNull()
  expect(screen.queryByText(/failed/u)).toBeNull()
  const rows = screen.getAllByRole('button', { name: 'Открыть событие' })
  expect(rows).toHaveLength(3)
  const [first] = rows
  if (!first) throw new Error('Missing event')
  fireEvent.click(first)
  expect(first).toHaveAttribute('aria-expanded', 'true')
  const filters = screen.getByText('Дата и фильтры')
  expect(filters.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(filters)
  expect(filters.closest('details')).toHaveAttribute('open')
})

it('выносит общие задания в тему и не запрашивает текущие попытки для прошлой ревизии', async () => {
  const attempts = vi.fn(() => jsonResponse(v28Attempts))
  const { router } = mount(
    origin + '&daily=true#visual',
    () => jsonResponse({ ...emptyPage, data: dailyFailures }),
    true,
    attempts,
  )
  expect(
    await screen.findByText(/Задания с неудачными попытками/u),
  ).toHaveTextContent(jobKey)
  expect(screen.getAllByText(jobKey)).toHaveLength(1)
  expect(attempts).toHaveBeenCalledTimes(3)
  await act(async () => {
    await router.navigate(
      origin + '&daily=true&revision_id=' + revisionId + '#visual',
    )
  })
  expect(
    await screen.findByRole('heading', { name: 'Сборки с ошибкой' }),
  ).toBeVisible()
  expect(screen.queryByText(jobKey)).toBeNull()
  expect(attempts).toHaveBeenCalledTimes(3)
})
