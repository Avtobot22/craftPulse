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
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import type { components } from '@/shared/api'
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
  taskReference,
  taskTitle,
} from '../../../test/task-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

vi.mock('@gravity-ui/charts', () => ({ Chart: () => null }))

beforeAll(async () => {
  await import('@/pages/team-report')
})

type Schemas = components['schemas']
const [team] = teams.data
const [project] = projects.data
if (!team || !project) throw new Error('Expected one team and project fixture')
const teamId = team.id
const otherProject = {
  ...project,
  id: '0193a5b0-4444-7000-8000-000000000002',
  name: 'Delivery',
}
const revisionId = '0193a5b0-a1a1-7000-8000-000000000002'
const oldRevisionId = '0193a5b0-a1a1-7000-8000-000000000001'
const seriesId = '0193a5b0-a2a2-7000-8000-000000000001'
const pointStart = '2026-10-05T00:00:00Z'
const period = { from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z' }
const reportUrl = `/reports/team?${new URLSearchParams({ team_id: teamId, ...period, step: 'week' }).toString()}`
const reportApi = `/api/v1/teams/${teamId}/report`
const processOwner = {
  ...currentUser,
  actions: [...currentUser.actions, 'process.manage'],
  roles: [
    ...currentUser.roles,
    {
      role: 'process_owner',
      team_id: teamId,
      project_id: null,
      service_id: null,
      assigned_at: pointStart,
    },
  ],
} satisfies Schemas['CurrentUser']

function metric(
  metricId: string,
  value: number,
  options?: {
    estimator?: string
    value?: Partial<Schemas['MetricValue']>
  },
): Schemas['MetricSeries'] {
  return {
    metric_id: metricId,
    definition_version: 1,
    unit: options?.value?.unit ?? 'count',
    ...(options?.estimator ? { estimator: options.estimator } : {}),
    points: [
      {
        point_start: pointStart,
        value: {
          state: 'ASSESSED',
          value,
          unit: 'count',
          numerator: null,
          denominator: null,
          n: 24,
          bound: null,
          low_sample: false,
          excluded_count: 0,
          missing_count: 0,
          reason_code: null,
          ...options?.value,
        },
      },
    ],
  }
}

function report(
  id = revisionId,
  step: Schemas['TeamReport']['step'] = 'week',
): Schemas['TeamReport'] {
  return {
    team_id: teamId,
    period,
    step,
    grouping: 'current_structure',
    revision: {
      id,
      series_id: seriesId,
      revision_no: id === oldRevisionId ? 30 : 31,
      as_of: period.to,
      published_at: '2026-11-08T03:40:00Z',
      loading: false,
      irreproducible_reason: null,
    },
    metrics: [
      metric('T04', 9),
      metric('T05', 7),
      metric('T07', 2),
      metric('T12', 10),
      metric('T13', 0.3, {
        value: { unit: 'ratio', numerator: 3, denominator: 10, n: 10 },
      }),
      metric('T18', 2),
      metric('T38', 0.5, {
        estimator: 'size',
        value: { unit: 'ratio', denominator: 24, numerator: 12 },
      }),
    ],
    access_limited: false,
    access_notes: [],
  }
}

function revision(id: string, hasMapping = true): Schemas['Revision'] {
  return {
    ...report(id).revision,
    status: 'published',
    timezone: 'Europe/Moscow',
    knowledge_seq: 42,
    window: period,
    superseded_at: null,
    definitions: [],
    inputs: hasMapping
      ? [{ input_kind: 'mapping', input_id: teamId, version: '1' }]
      : [],
    source_watermarks: [],
  }
}

const queued = {
  id: '0193a5b0-a0a0-7000-8000-000000000001',
  kind: 'series_refresh',
  status: 'queued',
  created_at: period.to,
  updated_at: period.to,
  result_uri: null,
  error: null,
  retry_after_seconds: 3,
} satisfies Schemas['BackgroundOperation']

const cohort = {
  data: ['cancelled', 'duplicate'].map(
    (reason_code, item_no): Schemas['CohortItem'] => ({
      object: {
        kind: 'task',
        id: '0193a5b0-0800-7000-8000-00000000000' + String(item_no + 1),
        title: null,
        source_url: null,
        display_key: null,
      },
      item_no,
      role: 'numerator',
      value: 1,
      reason_code,
      basis_deleted: false,
    }),
  ),
  next_cursor: null,
  access_limited: false,
  access_notes: [],
} satisfies Schemas['CohortPage']

const multiProjectUser: Schemas['CurrentUser'] = {
  ...currentUser,
  areas: { ...currentUser.areas, projects: [project, otherProject] },
}
const disposers: (() => void)[] = []
function mount({
  path = reportUrl,
  user = multiProjectUser,
  read = (url: URL) =>
    jsonResponse(
      report(
        url.searchParams.get('revision_id') ?? revisionId,
        url.searchParams.get('step') === 'month' ? 'month' : 'week',
      ),
    ),
  refresh = () => jsonResponse(queued, 202),
  readRevision = (id: string) => revision(id),
  readCohort = () => cohort,
  readTargets = () => ({ data: [], next_cursor: null }),
  extraRead,
}: {
  path?: string
  user?: Schemas['CurrentUser']
  read?: (url: URL) => Response | Promise<Response>
  refresh?: () => Response | Promise<Response>
  readTargets?: (url: URL) => Schemas['TargetVersionPage']
  readRevision?: (id: string) => Schemas['Revision'] | Response
  readCohort?: (url: URL) => Schemas['CohortPage']
  extraRead?: (url: URL) => Response | Promise<Response> | undefined
} = {}) {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (input, init) => {
      if (typeof input !== 'string') throw new Error('Expected a request URL')
      const url = new URL(input, 'https://craftpulse.test')
      const extra = extraRead?.(url)
      if (extra) return extra
      switch (url.pathname) {
        case '/api/v1/me':
          return jsonResponse(user)
        case '/api/v1/teams':
          return jsonResponse(teams)
        case '/api/v1/projects':
          return jsonResponse({
            ...projects,
            data: [...projects.data, otherProject],
          } satisfies Schemas['ProjectPage'])
        case `/api/v1/teams/${teamId}/target-versions`:
          return jsonResponse(readTargets(url))
        case reportApi:
          return read(url)
        case `/api/v1/series/${seriesId}/refreshes`:
          if (
            init?.method !== 'POST' ||
            new Headers(init.headers).has('If-Match')
          )
            throw new Error('Expected an unversioned POST')
          return refresh()
        default: {
          const segments = url.pathname.split('/')
          if (segments[3] === 'revisions' && segments[4]) {
            if (segments[5] === 'cohort') return jsonResponse(readCohort(url))
            const data = readRevision(segments[4])
            return data instanceof Response ? data : jsonResponse(data)
          }
          throw new Error(`Unexpected URL ${url.pathname}`)
        }
      }
    })
  const runtime = createAppRuntime(fetcher)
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
  const currentSearch = () => new URLSearchParams(router.state.location.search)
  return { fetcher, router, currentSearch }
}
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  localStorage.clear()
  sessionStorage.clear()
})

const reportReady = () =>
  screen.findByRole('region', { name: 'Ревизия отчёта' }, { timeout: 3_000 })

describe('UI-20', () => {
  it(
    'switches the scale in the URL and sends the new step without applying the draft',
    { timeout: 10_000 },
    async () => {
      const { currentSearch, fetcher } = mount()
      await reportReady()
      fireEvent.change(screen.getByLabelText('Тип задачи'), {
        target: { value: 'bug' },
      })
      await chooseOption(
        screen.getByRole('combobox', { name: 'Масштаб' }),
        'Месяц',
      )
      await reportReady()
      expect(currentSearch().get('step')).toBe('month')
      expect(currentSearch().has('task_type')).toBe(false)
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining('step=month'),
        expect.anything(),
      )
      expect(screen.getByLabelText('Тип задачи')).toHaveValue('bug')
    },
  )

  it('opens the requested daily scale and sends the daily report query', async () => {
    const { fetcher } = mount({
      path: reportUrl.replace('step=week', 'step=day'),
    })
    await reportReady()
    expect(screen.getByRole('combobox', { name: 'Масштаб' })).toHaveTextContent(
      'День',
    )
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('step=day'),
      expect.anything(),
    )
  })

  it('applies and resets report filters while retaining the team scope', async () => {
    const { currentSearch, fetcher } = mount()
    await reportReady()
    fireEvent.click(screen.getByRole('combobox', { name: 'Проекты отчёта' }))
    const options = await screen.findByRole('listbox')
    fireEvent.click(within(options).getByRole('option', { name: 'Core' }))
    fireEvent.click(within(options).getByRole('option', { name: 'Delivery' }))
    fireEvent.keyDown(options, { key: 'Escape' })
    fireEvent.change(screen.getByLabelText('Тип задачи'), {
      target: { value: 'bug' },
    })
    expect(
      screen.getByRole('group', { name: 'Выбранные дополнительные фильтры' }),
    ).toHaveTextContent('Без разбиения')
    fireEvent.click(
      screen.getByRole('button', { name: 'Показать дополнительные фильтры' }),
    )
    fireEvent.change(screen.getByLabelText('Размер задачи'), {
      target: { value: 'unknown' },
    })
    fireEvent.click(screen.getByRole('combobox', { name: 'Разбиение' }))
    fireEvent.click(
      await screen.findByRole('option', { name: 'По размеру задачи' }),
    )
    expect(currentSearch().has('task_type')).toBe(false)
    fireEvent.click(
      screen.getByRole('button', { name: 'Скрыть дополнительные фильтры' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
    await reportReady()
    const chips = screen.getByRole('group', {
      name: 'Выбранные дополнительные фильтры',
    })
    expect(chips).toHaveTextContent('Размер: Без размера')
    expect(chips).toHaveTextContent('По размеру задачи')
    const projectFilter = screen.getByRole('combobox', {
      name: 'Проекты отчёта',
    })
    expect(projectFilter).toHaveTextContent('Core')
    expect(projectFilter).toHaveTextContent('Delivery')
    expect(currentSearch().getAll('report_project_id')).toEqual([
      project.id,
      otherProject.id,
    ])
    expect(currentSearch().get('task_type')).toBe('bug')
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(
        `project_id=${project.id}&project_id=${otherProject.id}&task_type=bug&size_label=unknown&group_by=size_label`,
      ),
      expect.anything(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }))
    expect(currentSearch().get('team_id')).toBe(teamId)
    expect(currentSearch().has('task_type')).toBe(false)
    expect(currentSearch().has('report_project_id')).toBe(false)
  })

  it('resets filters without clearing the selected project from the shell', async () => {
    const { currentSearch, fetcher } = mount({
      path: `${reportUrl}&project_id=${project.id}&task_type=bug`,
    })
    await reportReady()
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }))
    await reportReady()
    expect(currentSearch().get('project_id')).toBe(project.id)
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`step=week&project_id=${project.id}`),
      expect.anything(),
    )
  })

  it('restores a bookmarked filter, scale and historical revision on open', async () => {
    const { fetcher } = mount({
      path: `${reportUrl.replace('step=week', 'step=month')}&revision_id=${oldRevisionId}&task_type=feature`,
    })
    expect(await reportReady()).toHaveTextContent('Ревизия30')
    expect(screen.getByText('Закреплённая ревизия')).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Масштаб' })).toHaveTextContent(
      'Месяц',
    )
    expect(screen.getByLabelText('Тип задачи')).toHaveValue('feature')
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`revision_id=${oldRevisionId}`),
      expect.anything(),
    )
    expect(fetcher).toHaveBeenCalledWith(
      `/api/v1/revisions/${oldRevisionId}`,
      expect.anything(),
    )
    expect(screen.getByText('Europe/Moscow')).toBeVisible()
  })

  it.each([false, true])(
    'shows an unconfirmed mapping without a numeric value (process owner=%s)',
    async (canManage) => {
      mount({
        user: canManage ? processOwner : currentUser,
        read: () =>
          jsonResponse({
            ...report(),
            metrics: [
              metric('T41', 0, {
                value: {
                  state: 'NOT_EVALUATED',
                  value: null,
                  n: null,
                  reason_code: 'mapping_missing',
                },
              }),
            ],
          } satisfies Schemas['TeamReport']),
      })
      expect(
        await screen.findByText(/NOT_EVALUATED.*Сопоставление статусов/),
      ).toBeVisible()
      expect(screen.queryByText('0 шт.')).not.toBeInTheDocument()
      const settings = screen.queryByRole('link', {
        name: 'Настроить сопоставление',
      })
      if (canManage)
        expect(settings).toHaveAttribute(
          'href',
          `/settings/process?team_id=${teamId}`,
        )
      else expect(settings).not.toBeInTheDocument()
    },
  )

  it.each(['task_type', 'size_label'])(
    'keeps the missing-mapping explanation after applying %s grouping',
    async (groupBy) => {
      mount({
        user: processOwner,
        readRevision: (id) => revision(id, false),
        read: (url) =>
          jsonResponse({
            ...report(),
            metrics: url.searchParams.has('group_by')
              ? []
              : [
                  metric('T41', 0, {
                    value: {
                      state: 'NOT_EVALUATED',
                      value: null,
                      reason_code: 'mapping_missing',
                    },
                  }),
                ],
          } satisfies Schemas['TeamReport']),
      })
      await screen.findByText(/NOT_EVALUATED.*Сопоставление статусов/)
      fireEvent.click(
        screen.getByRole('button', { name: 'Показать дополнительные фильтры' }),
      )
      fireEvent.click(screen.getByRole('combobox', { name: 'Разбиение' }))
      fireEvent.click(
        await screen.findByRole('option', {
          name:
            groupBy === 'task_type' ? 'По типу задачи' : 'По размеру задачи',
        }),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
      await reportReady()
      expect(
        screen.getByText(/NOT_EVALUATED.*Сопоставление статусов/),
      ).toBeVisible()
      expect(
        screen.getByRole('link', { name: 'Настроить сопоставление' }),
      ).toHaveAttribute('href', `/settings/process?team_id=${teamId}`)
      expect(screen.queryByText('0 шт.')).not.toBeInTheDocument()
    },
  )

  it('keeps the empty selection for an empty grouping with a confirmed mapping', async () => {
    mount({
      path: `${reportUrl}&group_by=task_type`,
      user: processOwner,
      read: () =>
        jsonResponse({
          ...report(),
          metrics: [],
        } satisfies Schemas['TeamReport']),
    })
    expect(
      await screen.findByText(
        'Нет задач за выбранный период в доступной области.',
      ),
    ).toBeVisible()
    expect(
      screen.queryByRole('link', { name: 'Настроить сопоставление' }),
    ).not.toBeInTheDocument()
  })

  it('labels permission limits and incomplete history without showing access-note identifiers', async () => {
    mount({
      read: () => {
        const response = report()
        return jsonResponse({
          ...response,
          revision: {
            ...response.revision,
            loading: true,
            irreproducible_reason: 'basis_deleted',
          },
          access_limited: true,
          access_notes: [
            { code: 'restricted_by_access', connection_id: project.id },
          ],
        } satisfies Schemas['TeamReport'])
      },
    })
    expect(await screen.findByText('Доступ к данным ограничен')).toBeVisible()
    expect(screen.getByText(/Загрузка истории не завершена/)).toBeVisible()
    expect(screen.getByText(/Ревизия невоспроизводима/)).toBeVisible()
    expect(screen.queryByText(project.id)).not.toBeInTheDocument()
  })

  it('переключает карточки всего отчёта, сохраняя границы, выборку и переход к точке', async () => {
    const response = report()
    const { router } = mount({
      path: reportUrl + '#classic',
      read: () =>
        jsonResponse({
          ...response,
          metrics: [
            ...response.metrics,
            metric('T16', 0, {
              estimator: 'active',
              value: {
                unit: 'seconds',
                value: null,
                n: 5,
                state: 'BOUNDED',
                bound: { kind: 'lower', value: 7200 },
                missing_count: 1,
                reason_code: 'history_incomplete',
              },
            }),
            metric('T34', 0, {
              estimator: 'p85',
              value: {
                unit: 'seconds',
                value: null,
                n: 0,
                state: 'NOT_APPLICABLE',
                low_sample: true,
              },
            }),
          ],
        }),
    })
    const name = 'Время по состояниям, В работе'
    const action = { name: name + ': Не менее 2 ч' }
    const original = await screen.findByRole('button', action)
    expect(screen.getByText('Объектов в выборке: 5')).toBeVisible()
    fireEvent.click(screen.getByText('Новый вид'))
    const card = within(await screen.findByRole('article', { name }))
    expect(card.getByRole('button', action)).toHaveAttribute('id', original.id)
    expect(card.getByText('известна граница')).toBeVisible()
    expect(card.getByText('История получена не полностью')).toBeVisible()
    fireEvent.click(card.getByText('Расчёт'))
    expect(card.getByText('Пропущено').nextElementSibling).toHaveTextContent(
      '1',
    )
    expect(
      card.getByText('Проверьте границу загрузки истории у источника.'),
    ).toBeVisible()
    const empty = within(
      screen.getByRole('article', {
        name: 'От передачи задачи до продвижения, 85-й процентиль',
      }),
    )
    expect(empty.getByText('В выборке').nextElementSibling).toHaveTextContent(
      '0',
    )
    expect(empty.getByText('Не рассчитано')).toBeVisible()
    expect(empty.getByText('Малая выборка')).toBeVisible()
    for (const title of [
      'В работе',
      'Начали работу',
      'Впервые завершили',
      'Отмены и дубликаты',
      'Полнота полей, Размер',
    ]) {
      expect(screen.getByRole('article', { name: title })).toBeVisible()
    }
    fireEvent.click(screen.getByText('Старый вид'))
    expect(await screen.findByText('Объектов в выборке: 5')).toBeVisible()
    expect(screen.queryByRole('article', { name })).toBeNull()
    fireEvent.click(screen.getByText('Новый вид'))
    fireEvent.click(await screen.findByRole('button', action))
    await waitFor(() => {
      expect(router.state.location.pathname).toContain('/metrics/T16')
    })
    expect(
      new URLSearchParams(router.state.location.search).get('estimator'),
    ).toBe('active')
  })

  it('keeps cancellation reasons and blocked WIP separate from completion', async () => {
    const { fetcher } = mount()
    const throughput = await screen.findByRole('region', {
      name: 'Вход и выход задач',
    })
    const completion = within(throughput).getByRole('button', {
      name: /Впервые завершённые задачи, .* 7 шт/,
    })
    expect(completion).toBeVisible()
    expect(
      within(throughput).getByRole('button', {
        name: 'Отмены и дубликаты: 2 шт.',
      }),
    ).toBeVisible()
    fireEvent.click(
      within(throughput).getByRole('button', { name: 'Показать причины' }),
    )
    expect(await screen.findByText('Отменены: 1')).toBeVisible()
    expect(screen.getByText('Признаны дубликатами: 1')).toBeVisible()
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`/revisions/${revisionId}/cohort?metric_id=T07`),
      expect.anything(),
    )
    const wip = screen.getByRole('region', {
      name: 'Задачи в работе и блокировки',
    })
    expect(
      within(wip).getByRole('button', {
        name: /Задачи в работе \(WIP\), .* 10 шт/,
      }),
    ).toBeVisible()
    expect(
      within(wip).getByRole('button', {
        name: /Заблокированные задачи внутри WIP, .* 3 шт.*Доля в WIP: 30\s*%/,
      }),
    ).toBeVisible()
  })

  it('marks cancellation reasons as partial when a cohort item has lost its basis', async () => {
    mount({
      readCohort: () => ({
        ...cohort,
        data: cohort.data.map((item) =>
          item.reason_code === 'duplicate'
            ? { ...item, reason_code: null, basis_deleted: true }
            : item,
        ),
      }),
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Показать причины' }),
    )
    expect(
      await screen.findByText('Причины доступны только для части закрытий.'),
    ).toBeVisible()
    expect(screen.getByText('Отменены: 1')).toBeVisible()
  })

  it.each(['report_project_id', 'project_id'])(
    'loads cancellation reasons from the cohort narrowed by %s',
    async (projectParam) => {
      const { fetcher } = mount({
        path: `${reportUrl}&${projectParam}=${project.id}&revision_id=${oldRevisionId}`,
      })
      fireEvent.click(
        await screen.findByRole('button', { name: 'Показать причины' }),
      )
      expect(await screen.findByText('Отменены: 1')).toBeVisible()
      expect(screen.getByText('Признаны дубликатами: 1')).toBeVisible()
      expect(fetcher).toHaveBeenCalledWith(
        `/api/v1/revisions/${oldRevisionId}/cohort?${new URLSearchParams({
          metric_id: 'T07',
          point_start: pointStart,
          role: 'numerator',
          project_id: project.id,
        }).toString()}`,
        expect.anything(),
      )
    },
  )

  it('shows freshness dates from the visible metrics when source watermarks are restricted', async () => {
    const response = report()
    mount({
      read: () =>
        jsonResponse({
          ...response,
          access_limited: true,
          metrics: [
            metric('T40', 3600, {
              estimator: 'lag',
              value: { unit: 'seconds' },
            }),
            metric('T40', 7200, {
              estimator: 'last_success_age',
              value: { unit: 'seconds' },
            }),
          ],
        } satisfies Schemas['TeamReport']),
      readRevision: (id) => ({
        ...revision(id),
        source_watermarks: [
          {
            connection_id: project.id,
            watermark: '2026-10-31T20:00:00Z',
            completeness: 'complete',
          },
        ],
      }),
    })
    const freshness = await screen.findByRole('region', {
      name: 'Свежесть данных',
    })
    expect(
      within(freshness)
        .getByText(/Самая ранняя отметка загрузки/)
        .querySelector('time'),
    ).toHaveAttribute('datetime', '2026-10-31T23:00:00.000Z')
    expect(
      within(freshness)
        .getByText(/Самая ранняя из последних успешных/)
        .querySelector('time'),
    ).toHaveAttribute('datetime', '2026-10-31T22:00:00.000Z')
    expect(
      within(freshness).queryByRole('list', {
        name: 'Отметки загрузки источников',
      }),
    ).not.toBeInTheDocument()
  })

  it('shows a zero freshness age as a date boundary', async () => {
    const response = report()
    response.metrics = [
      metric('T40', 0, {
        estimator: 'last_success_age',
        value: { unit: 'seconds' },
      }),
    ]
    mount({ read: () => jsonResponse(response) })
    expect(
      await screen.findByText(/Самая ранняя из последних успешных.*не ранее/),
    ).toBeVisible()
  })

  it('follows a scheduled publication while the report is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      let response = report(oldRevisionId)
      const { fetcher } = mount({ read: () => jsonResponse(response) })
      expect(await reportReady()).toHaveTextContent('Ревизия30')

      response = report()
      await act(() => vi.advanceTimersByTimeAsync(15_000))

      await waitFor(async () => {
        expect(await reportReady()).toHaveTextContent('Ревизия31')
      })
      expect(
        fetcher.mock.calls.some(([, options]) => options?.method === 'POST'),
      ).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the published revision during refresh and changes it only on a later read', async () => {
    let accept: (value: Response) => void = () => {
      throw new Error('Refresh not started')
    }
    const pending = new Promise<Response>((resolve) => {
      accept = resolve
    })
    let response = report(oldRevisionId)
    const { fetcher } = mount({
      read: () => jsonResponse(response),
      refresh: () => pending,
    })
    await reportReady()
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }))
    expect(await reportReady()).toHaveTextContent('Ревизия30')
    expect(fetcher).toHaveBeenCalledWith(
      `/api/v1/series/${seriesId}/refreshes`,
      expect.objectContaining({ method: 'POST' }),
    )
    act(() => {
      accept(jsonResponse(queued, 202))
    })
    expect(
      await screen.findByText(/Пересчёт поставлен в очередь/),
    ).toBeVisible()
    expect(await reportReady()).toHaveTextContent('Ревизия30')
    response = report()
    response.revision.published_at = null
    fireEvent.click(screen.getByRole('button', { name: 'Перечитать отчёт' }))
    expect(
      await screen.findByText('Новая ревизия ещё не опубликована.'),
    ).toBeVisible()
    expect(await reportReady()).toHaveTextContent('Ревизия30')
    expect(fetcher).not.toHaveBeenCalledWith(
      `/api/v1/revisions/${revisionId}`,
      expect.anything(),
    )

    response = { ...report(), metrics: [metric('T05', 11)] }
    fireEvent.click(screen.getByRole('button', { name: 'Перечитать отчёт' }))
    await waitFor(() => {
      expect(
        screen.getByRole('region', { name: 'Ревизия отчёта' }),
      ).toHaveTextContent('Ревизия31')
    })
    const flow = screen.getByRole('region', {
      name: 'Начало и завершение работы',
    })
    expect(within(flow).getByRole('button', { name: /11 шт\./ })).toBeVisible()
    expect(within(flow).queryByRole('button', { name: /7 шт\./ })).toBeNull()
  })

  it('opens the passport of a T05 point and restores the report', async () => {
    const { currentSearch, router } = mount({
      path: `${reportUrl}&task_type=bug`,
    })
    const chart = await screen.findByRole('region', {
      name: 'Начало и завершение работы',
    })
    const target = within(chart).getByRole('button', {
      name: /Впервые завершённые задачи,/,
    })
    target.focus()
    fireEvent.click(target)
    expect(
      await screen.findByRole('heading', { name: 'Паспорт показателя' }),
    ).toBeVisible()
    expect(router.state.location.pathname).toBe(
      `/reports/revisions/${revisionId}/metrics/T05`,
    )
    expect(currentSearch().get('point_start')).toBe(pointStart)
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к отчёту' }))
    const restored = await screen.findByRole('region', {
      name: 'Начало и завершение работы',
    })
    expect(router.state.location.pathname).toBe('/reports/team')
    expect(currentSearch().get('task_type')).toBe('bug')
    expect(currentSearch().get('from')).toBe(period.from)
    await waitFor(() => {
      expect(
        within(restored).getByRole('button', {
          name: /Впервые завершённые задачи,/,
        }),
      ).toBeVisible()
    })
  })

  it('возвращает в отчёт после смены вида панели в паспорте', async () => {
    const { router } = mount({ path: reportUrl + '&task_type=bug' })
    const chart = await screen.findByRole('region', {
      name: 'Начало и завершение работы',
    })
    const reportLocation = router.state.location
    fireEvent.click(
      within(chart).getByRole('button', {
        name: /Впервые завершённые задачи,/,
      }),
    )
    await screen.findByRole('heading', { name: 'Паспорт показателя' })
    fireEvent.click(screen.getByRole('button', { name: /Область просмотра/ }))
    const scope = within(
      await screen.findByRole('dialog', { name: 'Выбор области' }),
    )
    fireEvent.click(scope.getByRole('combobox', { name: 'Вид панели' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Обзор' }))
    fireEvent.click(scope.getByRole('button', { name: 'Закрыть' }))
    expect(new URLSearchParams(router.state.location.search).get('view')).toBe(
      'overview',
    )

    fireEvent.click(screen.getByText('Вернуться к отчёту'))
    await reportReady()
    expect(router.state.location).toEqual(reportLocation)
  })

  it('preserves the URL after a read error and retries the same report', async () => {
    const read = vi
      .fn(() => jsonResponse(report()))
      .mockReturnValueOnce(problemResponse('internal_error', 500))
    const { currentSearch } = mount({
      path: `${reportUrl}&task_type=bug`,
      read,
    })
    expect(
      await screen.findByText('Не удалось прочитать отчёт команды'),
    ).toBeVisible()
    expect(currentSearch().get('task_type')).toBe('bug')
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await reportReady()).toHaveTextContent('Ревизия31')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('hides the previously loaded values when access is revoked on reread', async () => {
    const read = vi
      .fn(() => jsonResponse(report()))
      .mockReturnValueOnce(jsonResponse(report()))
      .mockReturnValueOnce(problemResponse('forbidden', 403))
    mount({ read })
    await reportReady()
    fireEvent.click(screen.getByRole('button', { name: 'Перечитать отчёт' }))
    expect(
      await screen.findByRole('heading', {
        name: 'Объект или область недоступны',
      }),
    ).toBeVisible()
    expect(
      screen.queryByRole('region', { name: 'Ревизия отчёта' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'Вход и выход задач' }),
    ).not.toBeInTheDocument()
  })

  it('validates the half-open period before reading it', async () => {
    const { currentSearch, fetcher } = mount()
    await reportReady()
    pasteCalendar(
      screen.getByLabelText('Период (UTC)'),
      '01.10.2026 00:00 — 01.10.2026 00:00',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }))
    expect(
      await screen.findByText('Конец периода должен быть позже начала.'),
    ).toBeVisible()
    expect(currentSearch().get('to')).toBe(period.to)
    expect(
      fetcher.mock.calls.filter(
        ([input]) => typeof input === 'string' && input.startsWith(reportApi),
      ),
    ).toHaveLength(1)
  })

  it('warns when a failed permission check could make activity appear zero', async () => {
    mount({
      read: () =>
        jsonResponse({
          ...report(),
          access_limited: true,
          access_notes: [{ code: 'access_check_unavailable' }],
        }),
    })
    expect(
      await screen.findByText(/Значения могут быть занижены/),
    ).toBeVisible()
  })

  it('plots confirmed counts with their bounds and gives durations a time axis', async () => {
    const response = report()
    response.metrics = [
      metric('T04', 0, {
        value: {
          state: 'BOUNDED',
          value: null,
          numerator: 113,
          n: 113,
          bound: { kind: 'upper', value: 115 },
          missing_count: 2,
          reason_code: 'event_order_conflict',
        },
      }),
      metric('T05', 0, {
        value: {
          state: 'UNKNOWN',
          value: null,
          n: 105,
          reason_code: 'history_incomplete',
        },
      }),
      metric('T09', 790004, {
        estimator: 'p50',
        value: { unit: 'seconds', state: 'PROVISIONAL' },
      }),
      metric('A09', 6, { estimator: 'p85', value: { unit: 'seconds' } }),
    ]
    mount({
      user: { ...currentUser, actions: [...currentUser.actions, 'mr.read'] },
      extraRead: (url) =>
        url.pathname === '/api/v1/merge-requests'
          ? jsonResponse({
              data: [],
              next_cursor: null,
              access_limited: false,
              access_notes: [],
            })
          : undefined,
      read: () => jsonResponse(response),
    })
    const flow = within(
      await screen.findByRole('region', { name: 'Начало и завершение работы' }),
    )
    expect(
      flow.getByRole('button', { name: /Начатые задачи, .*113–115/ }),
    ).toBeVisible()
    expect(
      flow.getByRole('button', {
        name: /Впервые завершённые задачи, .*Не рассчитано/,
      }),
    ).toBeVisible()
    expect(
      flow.queryByText(/Нет рассчитанных значений/),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Начали работу: 113–115 шт.' }),
    ).toBeVisible()
    expect(flow.getByText(/Единица измерения: шт\. Часовой пояс/)).toBeVisible()
    const lead = within(
      screen.getByRole('region', { name: 'Сколько ждёт заказчик' }),
    )
    expect(lead.getByText(/Единица измерения: ч\./)).toBeVisible()
    expect(lead.getByRole('button', { name: /9 д 3 ч/ })).toBeVisible()
    expect(
      screen.getByRole('button', { name: /слияния, p85, .*6 с/ }),
    ).toBeVisible()
  })

  it('labels an empty task cohort and keeps the measured zero points', async () => {
    const response = report()
    response.metrics = [
      metric('T04', 0),
      metric('T39', 0, {
        value: { state: 'NOT_APPLICABLE', value: null, n: 0, unit: 'ratio' },
      }),
    ]
    mount({ read: () => jsonResponse(response) })
    expect(
      await screen.findByRole('status', { name: 'Нет объектов по фильтрам' }),
    ).toBeVisible()
    expect(
      within(
        screen.getByRole('region', { name: 'Начало и завершение работы' }),
      ).getByRole('button', { name: /Начатые задачи, .* 0 шт/ }),
    ).toBeVisible()
  })

  it('does not treat imported tasks with incomplete history as an unconfigured source', async () => {
    const response = report()
    response.metrics = [
      metric('T39', 0, {
        value: { unit: 'ratio', numerator: 0, denominator: 24 },
      }),
      metric('T40', 0, {
        estimator: 'lag',
        value: {
          unit: 'seconds',
          state: 'NOT_APPLICABLE',
          value: null,
          n: 0,
        },
      }),
    ]
    mount({ read: () => jsonResponse(response) })
    expect(await screen.findByText('Полнота истории')).toBeVisible()
    expect(
      screen.queryByRole('status', { name: 'Источник не настроен' }),
    ).not.toBeInTheDocument()
  })

  it.each([
    ['Нет объектов по фильтрам', '', false],
    ['История ещё не получена', '', true],
    ['Источник не настроен', 'source_not_configured', false],
  ])('distinguishes an empty report: %s', async (message, reason, loading) => {
    const response = report()
    mount({
      read: () =>
        jsonResponse({
          ...response,
          revision: { ...response.revision, loading },
          metrics: reason
            ? [
                metric('T40', 0, {
                  value: { value: null, state: 'UNKNOWN', reason_code: reason },
                }),
              ]
            : [],
        } satisfies Schemas['TeamReport']),
    })
    expect(await screen.findByRole('status', { name: message })).toBeVisible()
  })
})

const detailReport = (...metrics: Schemas['MetricSeries'][]) => ({
  ...report(),
  metrics: [...report().metrics, ...metrics],
})

const unknownTarget = {
  state: 'UNKNOWN',
  value: null,
  reason_code: 'target_missing',
  missing_count: 2,
  n: 0,
} satisfies Partial<Schemas['MetricValue']>

const reopening = metric('T23', 0.5, {
  value: {
    unit: 'ratio',
    numerator: 2,
    denominator: 4,
    n: 4,
    excluded_count: 3,
  },
})

function detailTask(
  index: number,
  data: Partial<Schemas['CohortItem']> = {},
): Schemas['CohortItem'] {
  const key = `CORE-${String(index)}`
  return {
    object: {
      kind: 'task',
      id: `0193a5b0-0800-7000-8000-${String(index).padStart(12, '0')}`,
      display_key: key,
      source_url: `https://jira.example/browse/${key}`,
      title: null,
    },
    item_no: 0,
    basis_deleted: false,
    task_type: 'Story',
    size_label: 'S',
    value: 3600,
    role: 'numerator',
    reason_code: null,
    ...data,
  }
}

describe('UI-20: длительности, возраст, целевые сроки и переоткрытия', () => {
  it('shows the paginated T08 sample with its original values and a column without size', async () => {
    const readCohort = vi.fn((url: URL) => ({
      ...cohort,
      data: url.searchParams.has('cursor')
        ? [
            detailTask(2, { size_label: null, value: 10800 }),
            detailTask(3, { role: 'excluded', value: null }),
          ]
        : [detailTask(1), detailTask(4, { value: 7200 })],
      next_cursor: url.searchParams.has('cursor') ? null : 'page-2',
    }))
    mount({
      read: () =>
        jsonResponse(
          detailReport(
            metric('T08', 7200, {
              estimator: 'p50',
              value: { unit: 'seconds', n: 3 },
            }),
            metric('T08', 10800, {
              estimator: 'p85',
              value: { unit: 'seconds', n: 3 },
            }),
          ),
        ),
      readCohort,
    })
    const chart = await screen.findByRole('figure', {
      name: /Длительность отдельных задач/,
    })
    const markers = within(chart).getAllByRole('link')
    expect(markers).toHaveLength(3)
    expect(
      within(chart).getByRole('link', { name: 'CORE-1 (3600 с)' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('/tasks/' + detailTask(1).object.id),
    )
    expect(
      within(chart).getByRole('link', { name: 'CORE-4 (7200 с)' }),
    ).toBeVisible()
    expect(
      within(chart).getByRole('link', { name: 'CORE-2 (10800 с)' }),
    ).toBeVisible()
    expect(await within(chart).findByText('Без размера')).toBeVisible()
    expect(within(chart).getByRole('button', { name: 'n = 1' })).toBeVisible()
    expect(
      readCohort.mock.calls.map(([url]) => [
        url.pathname,
        url.searchParams.get('metric_id'),
        url.searchParams.get('point_start'),
        url.searchParams.get('cursor'),
      ]),
    ).toEqual([
      [`/api/v1/revisions/${revisionId}/cohort`, 'T08', pointStart, null],
      [`/api/v1/revisions/${revisionId}/cohort`, 'T08', pointStart, 'page-2'],
    ])
    const distribution = screen.getByRole('table', {
      name: 'Длительность по типу и размеру',
    })
    const row = within(distribution).getByRole('row', { name: /Story \/ S/ })
    expect(within(row).getByRole('button', { name: '1 ч' })).toBeVisible()
    expect(within(row).getByRole('button', { name: '2 ч' })).toBeVisible()
    expect(within(row).getByText(/Малая выборка/)).toBeVisible()
  })

  it('returns from a T08 group passport to the selected cohort step', async () => {
    const duration = metric('T08', 3600, {
      estimator: 'p50',
      value: { unit: 'seconds', n: 1 },
    })
    const [point] = duration.points
    if (!point) throw new Error('Expected a point fixture')
    const older = { ...point, point_start: period.from }
    const { router, currentSearch } = mount({
      read: () =>
        jsonResponse(detailReport({ ...duration, points: [older, point] })),
      readCohort: (url) => ({
        ...cohort,
        data: [
          url.searchParams.get('point_start') === period.from
            ? detailTask(2, { size_label: null })
            : detailTask(1),
        ],
      }),
    })
    const select = await screen.findByLabelText('Шаг длительности')
    await chooseOption(select, /^1 окт\. 2026\b/u)
    const chart = await screen.findByRole('figure', {
      name: /Длительность отдельных задач/,
    })
    expect(await within(chart).findByText('Без размера')).toBeVisible()
    fireEvent.click(within(chart).getByRole('button', { name: 'n = 1' }))
    await screen.findByRole('heading', { name: 'Паспорт показателя' })
    expect(router.state.location.pathname).toBe(
      ['/reports/revisions', revisionId, 'metrics', 'T08'].join('/'),
    )
    expect(currentSearch().get('point_start')).toBe(period.from)
    expect(currentSearch().get('size_label')).toBe('unknown')
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к отчёту' }))
    const restored = await screen.findByRole('figure', {
      name: /Длительность отдельных задач/,
    })
    expect(screen.getByLabelText('Шаг длительности')).toHaveTextContent(
      /^1 окт\. 2026\b/u,
    )
    await waitFor(() => {
      expect(
        within(restored).getByRole('button', { name: 'n = 1' }),
      ).toBeVisible()
    })
  })

  it.each([
    ['T10', 'Соблюдение целевых сроков', 'ratio'],
    ['T11', 'Возраст текущей работы и блокировки', 'count'],
  ])(
    'shows %s without a target as unknown with a count and without a percentage',
    async (metricId, title, unit) => {
      mount({
        read: () =>
          jsonResponse(
            detailReport(
              metric(metricId, 0, { value: { ...unknownTarget, unit } }),
            ),
          ),
      })
      const region = await screen.findByRole('region', { name: title })
      expect(
        within(region).getByRole('button', {
          name: 'Не рассчитано. Целевой срок не задан',
        }),
      ).toBeVisible()
      expect(within(region).getByRole('button', { name: '2' })).toBeVisible()
      expect(region).not.toHaveTextContent('%')
    },
  )

  it('shows current episode, full age, target ratios and time blocked from separate contributions', async () => {
    const { currentSearch } = mount({
      read: () =>
        jsonResponse(
          detailReport(
            metric('T14', 3600, {
              estimator: 'max',
              value: { unit: 'seconds' },
            }),
            metric('T11', 1, { value: { numerator: 1, denominator: 1 } }),
            metric('T15', 0.25, {
              value: { unit: 'ratio', numerator: 3600, denominator: 14400 },
            }),
          ),
        ),
      readCohort: (url) => ({
        ...cohort,
        data:
          url.searchParams.get('metric_id') === 'T14'
            ? [
                detailTask(1),
                detailTask(1, {
                  item_no: 1,
                  value: 10800,
                  reason_code: 'full_age',
                }),
                detailTask(2),
              ]
            : url.searchParams.get('metric_id') === 'T11'
              ? [
                  detailTask(1, { role: 'denominator', value: 1.5 }),
                  detailTask(2, {
                    role: 'missing',
                    value: null,
                    reason_code: 'target_missing',
                  }),
                ]
              : [
                  detailTask(1),
                  detailTask(1, {
                    item_no: 1,
                    role: 'denominator',
                    value: 14400,
                  }),
                  detailTask(2, { value: 0 }),
                ],
      }),
    })
    const age = await screen.findByRole('table', {
      name: 'Возраст задач в работе',
    })
    expect(
      within(age).getByRole('row', { name: /CORE-1 .*1 ч 3 ч 150\s*%/ }),
    ).toBeVisible()
    expect(
      within(age).getByRole('row', {
        name: /CORE-2 .*Не рассчитано, Целевой срок не задан/,
      }),
    ).toBeVisible()
    expect(await screen.findByRole('button', { name: '1 из 1' })).toBeVisible()
    const blocked = await screen.findByRole('table', {
      name: 'Блокировки за шаг',
    })
    expect(
      within(blocked).getByRole('row', { name: /CORE-1 1 ч 25\s*%/ }),
    ).toBeVisible()
    expect(within(blocked).queryByText('CORE-2')).not.toBeInTheDocument()
    fireEvent.click(
      within(within(age).getByRole('row', { name: /CORE-1/u })).getByRole(
        'button',
        { name: /^1 ч$/u },
      ),
    )
    expect(currentSearch().get('estimator')).toBe('max')
    expect(
      await screen.findByText(
        'Максимальный возраст текущего эпизода среди задач в работе на конец точки.',
      ),
    ).toBeVisible()
  })

  it('separates immature tasks from the T23 denominator and reads the observation window from the revision', async () => {
    mount({
      read: () => jsonResponse(detailReport(reopening)),
      readRevision: (id) => ({
        ...revision(id),
        definitions: [
          {
            metric_id: 'T23',
            definition_version: 1,
            name: 'Reopened',
            unit: 'ratio',
            catalog_ref: '#t23',
            parameters: { follow_up_days: 42 },
          },
        ],
      }),
    })
    const region = await screen.findByRole('region', {
      name: 'Переоткрытия workflow',
    })
    expect(
      within(region).getByText('42 дн. после первого завершения'),
    ).toBeVisible()
    expect(
      within(region).getByRole('button', { name: /50\s*% \(2 из 4\)/ }),
    ).toBeVisible()
    expect(
      within(region).getByRole('columnheader', { name: 'Незрелые задачи' }),
    ).toBeVisible()
    expect(within(region).getByRole('button', { name: '3' })).toBeVisible()
    expect(region).not.toHaveTextContent(/дефект|production/iu)
  })

  it.each([
    ['T10', 'Соблюдение целевых сроков'],
    ['T23', 'Переоткрытия workflow'],
  ])(
    'shows the selected %s value and its basis on return',
    async (metricId, title) => {
      const read = vi.fn((url: URL) => {
        const series = {
          ...reopening,
          metric_id: metricId,
          group: { size_label: 'S' },
        }
        const otherGroup = { ...series, group: { size_label: 'M' } }
        const [point] = reopening.points
        if (!point) throw new Error('Expected a point fixture')
        const older = {
          point_start: period.from,
          value: {
            ...point.value,
            value: 0.25,
            numerator: 1,
            denominator: 4,
          },
        }
        return jsonResponse({
          ...detailReport(otherGroup, {
            ...series,
            points: [...series.points, older],
          }),
          revision: {
            ...report().revision,
            id: url.searchParams.get('revision_id') ?? revisionId,
          },
        })
      })
      const { router, currentSearch } = mount({
        read,
        path:
          reportUrl +
          '&task_type=Story&group_by=size_label&report_project_id=' +
          project.id,
        readRevision: (id) => ({
          ...revision(id),
          inputs: [
            { input_kind: 'mapping', input_id: teamId, version: '1' },
            { input_kind: 'target', input_id: 'Story/S', version: '7' },
          ],
          definitions: [
            {
              metric_id: 'T23',
              definition_version: 1,
              name: 'Reopened',
              unit: 'ratio',
              catalog_ref: '#t23',
              parameters: { follow_up_days: 45 },
            },
          ],
        }),
      })
      const region = await screen.findByRole('region', { name: title })
      const selected = within(region).getByRole('button', { name: /1 из 4/ })
      fireEvent.click(selected)
      await screen.findByRole('heading', { name: 'Паспорт показателя' })
      expect(router.state.location.pathname).toBe(
        '/reports/revisions/' + revisionId + '/metrics/' + metricId,
      )
      expect(currentSearch().get('point_start')).toBe(period.from)

      const passport = await screen.findByRole('heading', { name: title })
      const section = passport.closest('section')
      if (!section) throw new Error('Expected passport section')
      const details = within(section)
      expect(await details.findByText(/^25\s*%$/u)).toBeVisible()
      expect(
        details.getByText('Числитель').nextElementSibling,
      ).toHaveTextContent(/^1$/u)
      expect(
        details.getByText('Знаменатель').nextElementSibling,
      ).toHaveTextContent(/^4$/u)
      if (metricId === 'T23') {
        expect(
          details.getByText(/Переоткрыты 1 из 4 завершённых задач/u),
        ).toBeVisible()
        expect(
          details.getByText('45 дн. после первого завершения'),
        ).toBeVisible()
        expect(
          details.getByText('Незрелые задачи').nextElementSibling,
        ).toHaveTextContent(/^3$/u)
      } else {
        expect(
          details.getByText('Целевой срок · Story/S · Версия 7'),
        ).toBeVisible()
      }
      const pinnedRead = read.mock.calls.at(-1)?.[0].searchParams
      expect(pinnedRead?.get('revision_id')).toBe(revisionId)
      expect(pinnedRead?.get('task_type')).toBe('Story')
      expect(pinnedRead?.get('group_by')).toBe('size_label')
      expect(currentSearch().get('group_value')).toBe('S')
      expect(pinnedRead?.getAll('project_id')).toEqual([project.id])

      fireEvent.click(
        screen.getByRole('button', { name: 'Вернуться к отчёту' }),
      )
      const restored = await screen.findByRole('region', { name: title })
      await waitFor(() => {
        expect(
          within(restored).getByRole('button', { name: /1 из 4/ }),
        ).toBeVisible()
      })
      expect(read.mock.calls.at(-1)?.[0].searchParams.get('revision_id')).toBe(
        revisionId,
      )
    },
  )

  it('opens the uncalculated T10 point without inventing a percentage', async () => {
    mount({
      read: () =>
        jsonResponse(
          detailReport(
            metric('T10', 0, { value: { ...unknownTarget, unit: 'ratio' } }),
          ),
        ),
    })
    const outcome = await screen.findByRole('region', {
      name: 'Соблюдение целевых сроков',
    })
    fireEvent.click(
      within(outcome).getByRole('button', { name: /Целевой срок не задан/u }),
    )
    expect(
      await screen.findByText('Не рассчитано', { exact: true }),
    ).toBeVisible()
    expect(screen.getByText('Целевой срок не задан')).toBeVisible()
    expect(
      screen.getByText('Знаменатель отсутствует или равен нулю'),
    ).toBeVisible()
    expect(screen.queryByText(/^\d+\s*%$/u)).toBeNull()
  })

  it('shows the latest target version of each group with its basis n', async () => {
    const target = {
      task_type: 'Story',
      size_label: 'S',
      version_no: 2,
      base_version_no: 1,
      duration_seconds: 7200,
      basis: 'historical_p85',
      basis_revision_id: revisionId,
      basis_value_seconds: 7200,
      basis_n: 11,
      basis_period: period,
      confirmed_by: currentUser.user.id,
      confirmed_at: pointStart,
    } satisfies Schemas['TargetVersion']
    mount({
      user: processOwner,
      read: () =>
        jsonResponse(
          detailReport(
            metric('T10', 1, {
              value: { unit: 'ratio', numerator: 1, denominator: 1 },
            }),
          ),
        ),
      readTargets: () => ({
        data: [
          target,
          { ...target, version_no: 1, base_version_no: null, basis_n: 5 },
        ],
        next_cursor: null,
      }),
    })
    expect(
      await screen.findByRole('row', { name: 'Story / S 2 2 ч 11' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('row', { name: 'Story / S 1 2 ч 5' }),
    ).not.toBeInTheDocument()
  })
})

function definition(metricId: 'T05' | 'T08'): Schemas['MetricDefinition'] {
  return {
    metric_id: metricId,
    definition_version: 1,
    name: metricId === 'T05' ? 'Завершено' : 'Cycle time',
    unit: metricId === 'T05' ? 'count' : 'seconds',
    catalog_ref: 'docs/product/metrics/tasks.md#' + metricId.toLowerCase(),
  }
}

function inspectionPath(
  metricId: string,
  id: string,
  isCohort = false,
  withTeam = true,
) {
  const search = new URL(reportUrl, 'https://craftpulse.test').searchParams
  if (!withTeam) search.delete('team_id')
  if (!isCohort) search.set('point_start', pointStart)
  const suffix = isCohort ? '/points/' + encodeURIComponent(pointStart) : ''
  return (
    '/reports/revisions/' +
    id +
    '/metrics/' +
    metricId +
    suffix +
    '?' +
    search.toString()
  )
}

const completion = metric('T05', 1, {
  value: { numerator: null, denominator: null, n: 1, excluded_count: 1 },
})

const cycle = metric('T08', 259200, {
  estimator: 'p85',
  value: { unit: 'seconds', n: 1, excluded_count: 1, low_sample: true },
})

function flowReport(id = revisionId) {
  return { ...report(id), metrics: [completion, cycle] }
}

function contribution(
  item_no: number,
  role: Schemas['CohortItem']['role'],
  key: string,
): Schemas['CohortItem'] {
  return {
    item_no,
    role,
    value: role === 'numerator' || role === 'denominator' ? 1 : null,
    reason_code: role === 'excluded' ? 'cancelled' : null,
    object: {
      kind: 'task',
      id: '0193a5b0-0800-7000-8000-' + String(item_no + 1).padStart(12, '0'),
      display_key: key,
      title: 'Задача ' + key,
      source_url: 'https://jira.example.test/browse/' + key,
    },
    basis_deleted: false,
  }
}

describe('Раскрытие точки отчёта', () => {
  it('показывает паспорт T05 и вклады A и B из V-03, возвращает фокус к числу', async () => {
    const { router } = mount({
      read: (url) =>
        jsonResponse(
          flowReport(url.searchParams.get('revision_id') ?? undefined),
        ),
      readRevision: (id) => ({
        ...revision(id),
        definitions: [definition('T05'), definition('T08')],
        inputs: [
          { input_kind: 'mapping', input_id: teamId, version: '2' },
          { input_kind: 'calendar', input_id: teamId, version: '3' },
          { input_kind: 'target', input_id: teamId, version: '4' },
          { input_kind: 'structure', input_id: teamId, version: '5' },
        ],
        source_watermarks: [
          {
            connection_id: teamId,
            connection_name: 'Трекер платёжной команды',
            watermark: pointStart,
            completeness: 'complete',
          },
        ],
      }),
      readCohort: (url) => {
        expect(url.searchParams.get('point_start')).toBe(pointStart)
        expect(url.searchParams.get('metric_id')).toBe('T05')
        return {
          ...cohort,
          data: [
            contribution(0, 'numerator', 'A'),
            { ...contribution(1, 'excluded', 'B'), item_no: 0 },
          ],
        }
      },
    })
    const chart = await screen.findByRole('region', {
      name: 'Начало и завершение работы',
    })
    const point = within(chart).getByRole('button', {
      name: /Впервые завершённые задачи,/u,
    })
    const targetId = point.id
    fireEvent.click(point)
    const openCohort = await screen.findByRole('link', {
      name: 'Открыть когорту точки',
    })
    expect(
      (await screen.findByText('Числитель')).nextElementSibling,
    ).toHaveTextContent(/^1$/u)
    expect(screen.getByText(/^Объектов в выборке\s+1$/u)).toBeInTheDocument()
    expect(screen.getByText(/Рабочий календарь.*Версия 3/u)).toBeInTheDocument()
    expect(screen.getByText(/Целевой срок.*Версия 4/u)).toBeInTheDocument()
    expect(screen.getByText(/Структура.*Версия 5/u)).toBeInTheDocument()
    expect(screen.getByText(/Полные данные/u)).toBeInTheDocument()
    expect(screen.getByText('Трекер платёжной команды')).toBeVisible()
    const sources = within(
      screen.getByRole('region', { name: 'Полнота по подключениям' }),
    )
    expect(sources.queryByText(new RegExp(teamId, 'u'))).not.toBeInTheDocument()
    expect(screen.getByText('Europe/Moscow')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Каталог показателей' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/Avtobot22/craftPulse/blob/main/docs/srs.md#t05',
    )
    fireEvent.click(openCohort)
    const a = await screen.findByRole('row', { name: /Задача A/u })
    const b = screen.getByRole('row', { name: /Задача B/u })
    expect(
      within(a).getByRole('cell', { name: 'Числитель' }),
    ).toBeInTheDocument()
    expect(
      within(b).getByRole('cell', { name: 'Исключено' }),
    ).toBeInTheDocument()
    expect(
      within(a).getByRole('link', { name: 'A · Задача A' }),
    ).toHaveAttribute('href', 'https://jira.example.test/browse/A')
    expect(await screen.findByText(/Числитель: 1/u)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к отчёту' }))
    await waitFor(() => {
      expect(
        router.state.location.pathname + router.state.location.search,
      ).toBe(reportUrl)
      expect(document.getElementById(targetId)).toBeVisible()
    })
  })

  it.each([
    { withTeam: true, context: 'с командой в ссылке' },
    { withTeam: false, context: 'без команды в ссылке' },
  ])(
    'открывает старый T08 и даёт ссылку на актуальный $context',
    async ({ withTeam }) => {
      mount({
        path:
          inspectionPath('T08', oldRevisionId, false, withTeam) +
          '&estimator=p85',
        read: (url) => {
          expect(withTeam).toBe(true)
          expect(url.searchParams.get('revision_id')).toBe(oldRevisionId)
          return jsonResponse(flowReport(oldRevisionId))
        },
        readRevision: (id) => ({
          ...revision(id),
          definitions: [definition('T08')],
          status: 'superseded',
          loading: true,
          superseded_at: period.to,
          irreproducible_reason: 'basis_deleted',
          knowledge_seq: 17,
        }),
        extraRead: (url) => {
          if (url.pathname !== '/api/v1/series/' + seriesId + '/data')
            return undefined
          expect(url.searchParams.get('metric_id')).toBe('T08')
          const id = url.searchParams.get('revision_id')
          if (id !== null) {
            expect(withTeam).toBe(false)
            expect(id).toBe(oldRevisionId)
          }
          return jsonResponse({
            series_id: seriesId,
            revision: report(id ?? revisionId).revision,
            metrics: [cycle],
            access_limited: false,
            access_notes: [],
          } satisfies Schemas['SeriesData'])
        },
      })
      expect(await screen.findByText(/Ревизия 30/u)).toBeInTheDocument()
      expect(screen.getByText('17')).toBeInTheDocument()
      expect(screen.getByText(/Ревизия ещё загружается/u)).toBeInTheDocument()
      expect(
        screen.getByText(/Ревизию нельзя воспроизвести.*Основание удалено/u),
      ).toBeInTheDocument()
      expect(await screen.findByText('Малая выборка')).toBeInTheDocument()
      expect(screen.getByText('3 д')).toBeInTheDocument()
      const latest = await screen.findByRole('link', {
        name: 'Открыть актуальную ревизию',
      })
      expect(latest).toHaveAttribute(
        'href',
        expect.stringContaining('/' + revisionId + '/metrics/T08'),
      )
      const next = new URL(
        latest.getAttribute('href') ?? '',
        'https://craftpulse.test',
      )
      expect(next.searchParams.get('point_start')).toBe(pointStart)
      expect(next.searchParams.get('estimator')).toBe('p85')
      expect(next.searchParams.get('team_id')).toBe(withTeam ? teamId : null)
    },
  )

  it('открывает роль по прямой ссылке и листает четыре роли курсором', async () => {
    const readCohort = vi.fn((url: URL): Schemas['CohortPage'] => {
      const role = url.searchParams.get('role')
      const cursor = url.searchParams.get('cursor')
      if (role === 'excluded')
        return { ...cohort, data: [contribution(0, 'excluded', 'B')] }
      if (cursor === 'page-2')
        return {
          ...cohort,
          data: [
            contribution(2, 'excluded', 'B'),
            contribution(3, 'missing', 'D'),
          ],
        }
      return {
        ...cohort,
        next_cursor: 'page-2',
        data: [
          contribution(0, 'numerator', 'A'),
          contribution(1, 'denominator', 'C'),
        ],
      }
    })
    const { router } = mount({
      path: inspectionPath('T05', revisionId, true, false) + '&role=excluded',
      extraRead: (url) => {
        if (url.pathname !== '/api/v1/series/' + seriesId + '/data')
          return undefined
        expect(url.searchParams.get('revision_id')).toBe(revisionId)
        expect(url.searchParams.get('metric_id')).toBe('T05')
        return jsonResponse({
          series_id: seriesId,
          revision: report().revision,
          metrics: [completion],
          access_limited: false,
          access_notes: [],
        } satisfies Schemas['SeriesData'])
      },
      readRevision: (id) => ({
        ...revision(id),
        definitions: [definition('T05')],
      }),
      readCohort,
    })
    expect(
      await screen.findByRole('row', { name: /Задача B/u }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Задача A')).not.toBeInTheDocument()
    expect(await screen.findByText(/Числитель: 1/u)).toBeInTheDocument()
    const filter = screen.getByRole('combobox', { name: 'Роль в формуле' })
    expect(filter).toHaveTextContent('Исключено')
    await chooseOption(filter, 'Все роли')
    expect(
      await screen.findByRole('cell', { name: 'Знаменатель' }),
    ).toBeInTheDocument()
    expect(router.state.location.search).not.toContain('role=')
    fireEvent.click(screen.getByRole('button', { name: 'Следующая страница' }))
    expect(
      await screen.findByRole('cell', { name: 'Пропущено' }),
    ).toBeInTheDocument()
    expect(
      within(
        screen.getByRole('navigation', { name: 'Страницы когорты' }),
      ).getByRole('status'),
    ).toHaveTextContent('Страница 2. Получено 2')
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Объекты точки' }),
      ).toBeVisible()
    })
    expect(
      screen.getByRole('button', { name: 'Следующая страница' }),
    ).toBeDisabled()
    expect(readCohort.mock.calls.at(-1)?.[0].searchParams.get('cursor')).toBe(
      'page-2',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущая страница' }))
    expect(
      await screen.findByRole('cell', { name: 'Числитель' }),
    ).toBeInTheDocument()
  })

  it('объясняет пустую когорту T05 с ограниченным доступом без счётчиков', async () => {
    mount({
      path: inspectionPath('T05', revisionId, true),
      read: () =>
        jsonResponse({
          ...flowReport(),
          metrics: [
            metric('T05', 0, {
              value: {
                state: 'NOT_EVALUATED',
                value: null,
                reason_code: 'mapping_missing',
              },
            }),
          ],
        }),
      readRevision: (id) => ({
        ...revision(id),
        definitions: [definition('T05')],
      }),
      readCohort: () => ({ ...cohort, access_limited: true, data: [] }),
    })
    expect(
      await screen.findByText(
        'Не рассчитано. Соответствие статусов не настроено',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/Числитель:|Знаменатель:/u),
    ).not.toBeInTheDocument()
  })

  it('показывает доступную часть когорты и скрывает содержимое удалённого основания', async () => {
    const privateItem = contribution(1, 'excluded', 'PRIVATE-1')
    mount({
      path: inspectionPath('T05', revisionId, true),
      read: () => jsonResponse(flowReport()),
      readRevision: (id) => ({
        ...revision(id),
        definitions: [definition('T05')],
      }),
      readCohort: () => ({
        ...cohort,
        access_limited: true,
        access_notes: [{ code: 'restricted_by_access' }],
        data: [
          contribution(0, 'numerator', 'A'),
          {
            ...privateItem,
            basis_deleted: true,
            value: 123,
            interval: { from: pointStart, to: null },
          },
        ],
      }),
    })
    expect(
      await screen.findByText('Есть закрытые результаты.'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('row', { name: 'Основание удалено' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/PRIVATE-1|123|получено|Числитель:/u),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /PRIVATE-1/u }),
    ).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /Раскрыть основания/u }),
    ).toHaveLength(1)
  })

  it('показывает в группе без размера только вклады этой группы', async () => {
    const groupedCompletion = { ...completion, group: { size_label: null } }
    const { fetcher } = mount({
      path:
        inspectionPath('T05', revisionId, true) +
        '&group_by=size_label&group_value=',
      read: () =>
        jsonResponse({ ...flowReport(), metrics: [groupedCompletion] }),
      readCohort: () => ({
        ...cohort,
        data: [
          contribution(0, 'numerator', 'A'),
          { ...contribution(1, 'numerator', 'OTHER'), size_label: 'L' },
        ],
      }),
    })
    expect(await screen.findByRole('row', { name: /Задача A/u })).toBeVisible()
    expect(
      screen.queryByRole('row', { name: /Задача OTHER/u }),
    ).not.toBeInTheDocument()
    expect(await screen.findByText(/Числитель: 1/u)).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringMatching(/\/cohort\?.*size_label=unknown/u),
      expect.anything(),
    )
  })

  it('показывает пустое состояние, когда в точке нет объектов', async () => {
    mount({
      path: inspectionPath('T05', revisionId, true),
      readCohort: () => ({ ...cohort, data: [] }),
    })
    expect(await screen.findByText('В точке нет объектов.')).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('ищет закреплённую версию определения в каталоге по курсору', async () => {
    mount({
      path: inspectionPath('T05', revisionId),
      read: () => jsonResponse(flowReport()),
      extraRead: (url) => {
        if (url.pathname !== '/api/v1/metric-definitions') return undefined
        const cursor = url.searchParams.get('cursor')
        return jsonResponse({
          data:
            cursor === 'definitions-2'
              ? [definition('T05')]
              : [
                  {
                    ...definition('T05'),
                    definition_version: 2,
                    name: 'Новое определение',
                  },
                ],
          next_cursor: cursor ? null : 'definitions-2',
        } satisfies Schemas['MetricDefinitionPage'])
      },
    })
    expect(
      await screen.findByText('Название в каталоге: Завершено'),
    ).toBeVisible()
    expect(screen.getByText(/Определение версии 1/u)).toBeVisible()
    expect(screen.queryByText('Новое определение')).not.toBeInTheDocument()
  })

  it.each([false, true])(
    'переходит на UI-04 при 404 ревизии (когорта: %s)',
    async (isCohort) => {
      const { router } = mount({
        path: inspectionPath('T05', oldRevisionId, isCohort),
        readRevision: () => problemResponse('not_found', 404),
      })
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/access-denied')
      })
      expect(screen.queryByText('Задача A')).not.toBeInTheDocument()
    },
  )

  it('раскрывает закреплённый интервал T08, блокировку и переходы статуса', async () => {
    const a = contribution(0, 'numerator', 'A')
    const taskId = a.object.id
    const from = '2026-10-02T00:00:00Z'
    const blockedFrom = '2026-10-03T00:00:00Z'
    const blockedTo = '2026-10-04T00:00:00Z'
    const event = (
      event_time: string,
      before_value: string,
      after_value: string,
    ): Schemas['TimelineEvent'] => ({
      id:
        '0193a5b0-e1e1-7000-8000-00000000000' +
        (event_time === from ? '1' : '2'),
      object: a.object,
      event_kind: 'field_change',
      field: 'status',
      before_value,
      after_value,
      actor: { kind: 'system', account_id: null, display_name: null },
      event_time,
      event_offset_seconds: 0,
      observed_at: event_time,
      observed_via: 'webhook',
      late: false,
    })
    mount({
      read: () => jsonResponse(flowReport()),
      readRevision: (id) => ({
        ...revision(id),
        definitions: [definition('T08')],
      }),
      readCohort: (url) => {
        expect(url.searchParams.get('metric_id')).toBe('T08')
        if (url.searchParams.has('estimator'))
          expect(url.searchParams.get('estimator')).toBe('p85')
        return {
          ...cohort,
          data: [
            {
              ...a,
              task_type: 'Story',
              size_label: 'S',
              value: 259200,
              interval: { from, to: pointStart },
            },
          ],
        }
      },
      extraRead: (url) => {
        const taskPath = '/api/v1/tasks/' + taskId
        if (url.pathname === taskPath)
          return jsonResponse({
            id: taskId,
            key: 'A',
            title: 'Задача A',
            project_id: project.id,
            status: { native_id: 'done', meaning: 'done', name: 'Готово' },
            task_type: null,
            size_label: null,
            team_id: teamId,
            age_seconds: null,
            over_target: null,
            updated_at: pointStart,
            source_url: a.object.source_url,
            target: null,
            blocked_intervals: [{ from: blockedFrom, to: blockedTo }],
            observations: [],
            links: [],
            redactions: [],
          } satisfies Schemas['TaskDetail'])
        if (url.pathname === taskPath + '/events')
          return jsonResponse({
            data: [
              event(pointStart, 'В работе', 'Готово'),
              event(from, 'Новая', 'В работе'),
              {
                ...event(blockedTo, 'В работе', 'Поздний статус'),
                id: '0193a5b0-e1e1-7000-8000-000000000003',
                observed_at: '2026-11-09T00:00:00Z',
              },
            ],
            next_cursor: null,
            access_limited: false,
            access_notes: [],
            history_from: null,
          })
        return undefined
      },
    })
    const table = await screen.findByRole('table', {
      name: 'Длительность по типу и размеру',
    })
    const [, p85] = within(table).getAllByRole('button', { name: '3 д 0 ч' })
    if (!p85) throw new Error('Expected a p85 point')
    fireEvent.click(p85)
    expect(await screen.findByText('Оценка ряда: p85')).toBeVisible()
    fireEvent.click(
      await screen.findByRole('link', { name: 'Открыть когорту точки' }),
    )
    const duration = await screen.findByRole('cell', { name: '3 д' })
    expect(duration).toBeVisible()
    expect(within(duration).getByTitle(/^259\s200 с$/u)).toBeInTheDocument()
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Раскрыть основания.*Задача A/u,
      }),
    )
    expect(
      screen.getByRole('heading', { name: 'Интервал вклада' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: 'Блокировки задачи' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', {
        name: 'Интервалы статусов по событиям',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'События задачи' }),
    ).toBeInTheDocument()
    await openRecords('Список событий')
    expect(await screen.findByText(/Новая → В работе/u)).toBeVisible()
    expect(screen.queryByText(/Поздний статус/u)).not.toBeInTheDocument()
  })
})

const reviewPoint = metric('X01', 0.5, {
  estimator: 'no_reviewer',
  value: {
    state: 'PROVISIONAL',
    unit: 'ratio',
    numerator: 1,
    denominator: 2,
    n: 5,
    excluded_count: 2,
    missing_count: 1,
  },
})
const olderPoint = '2026-10-02T00:00:00Z'
const matchingTask = {
  object: taskReference,
  item_no: 0,
  basis_deleted: false,
  role: 'numerator',
  value: 10800,
  task_age_seconds: 172800,
  reason_code: 'no_reviewer',
  signals: ['awaiting_reviewer', 'ci_failed'],
  task_type: 'Story',
  size_label: 'M',
} satisfies Schemas['CohortItem']

const taskReads = (url: URL): Response | undefined => {
  if (url.pathname === `/api/v1/tasks/${taskId}`)
    return jsonResponse(taskDetail)
  if (url.pathname === `/api/v1/tasks/${taskId}/events`)
    return jsonResponse(taskHistory)
  if (url.pathname === `/api/v1/merge-requests/${mergeRequest.id}`)
    return jsonResponse(mergeRequest)
  return undefined
}

describe('UI-20 cross metrics and MR queue', () => {
  it('shows the revision ratio, WIP, verified linkage gap, and missing states separately', async () => {
    mount({
      read: () =>
        jsonResponse({
          ...report(),
          metrics: [
            reviewPoint,
            metric('X02', 0.5, {
              estimator: 'missing_report',
              value: {
                state: 'NOT_EVALUATED',
                unit: 'ratio',
                value: null,
                n: null,
                reason_code: 'expected_report_profile_unavailable',
              },
            }),
          ],
        } satisfies Schemas['TeamReport']),
      readCohort: (url) => ({
        ...cohort,
        data:
          url.searchParams.get('role') === 'excluded'
            ? [
                {
                  ...matchingTask,
                  role: 'excluded',
                  reason_code: 'no_merge_request',
                },
                {
                  ...matchingTask,
                  item_no: 1,
                  role: 'excluded',
                  reason_code: 'not_applicable',
                },
              ]
            : [matchingTask],
      }),
    })
    const review = within(
      await screen.findByRole('region', {
        name: /с ожиданием ревью, Нет ревьюера/u,
      }),
    )
    expect(review.getByRole('button', { name: /50\s*%/u })).toBeInTheDocument()
    expect(review.getByText('Числитель').nextElementSibling).toHaveTextContent(
      /^1$/u,
    )
    expect(
      review.getByText('Знаменатель').nextElementSibling,
    ).toHaveTextContent(/^2$/u)
    expect(
      review.getByText('С неизвестным состоянием').nextElementSibling,
    ).toHaveTextContent(/^1$/u)
    expect(
      review.getByText(/^Всего задач в работе \(WIP\)\s+5$/u),
    ).toBeInTheDocument()
    expect(
      await review.findByText('Без подтверждённого MR: 1'),
    ).toBeInTheDocument()
    const row = review.getByRole('row', { name: /CORE-15/u })
    expect(
      within(row).getByRole('cell', { name: '2 д 0 ч' }),
    ).toBeInTheDocument()
    expect(within(row).getByRole('cell', { name: '3 ч' })).toBeInTheDocument()
    expect(
      within(row).getByText('Нет ревьюера, Ошибка или тайм-аут CI'),
    ).toBeInTheDocument()

    const missing = within(
      screen.getByRole('region', { name: /Отсутствует ожидаемый отчёт/u }),
    )
    expect(missing.getByText('не проверено')).toBeInTheDocument()
    expect(
      missing.getByRole('button', { name: 'Не рассчитано' }),
    ).toBeInTheDocument()
    expect(
      missing.queryByRole('button', { name: /%/u }),
    ).not.toBeInTheDocument()
  })

  it('restores the selected cross point after opening a task and tracks the same revision in UI-23 and UI-24', async () => {
    const point = reviewPoint.points[0]
    if (!point) throw new Error('Expected an X01 point')
    const { currentSearch, router } = mount({
      path: reportUrl + '&task_type=Story&size_label=M',
      read: () =>
        jsonResponse({
          ...report(),
          metrics: [
            {
              ...reviewPoint,
              points: [
                {
                  ...point,
                  value: {
                    ...point.value,
                    numerator: 0,
                    value: 0,
                    excluded_count: 0,
                  },
                },
                { ...point, point_start: olderPoint },
              ],
            },
          ],
        } satisfies Schemas['TeamReport']),
      readCohort: (url) => {
        expect(url.pathname).toContain(revisionId)
        expect(url.searchParams.get('estimator')).toBe('no_reviewer')
        expect(url.searchParams.get('point_start')).toBe(olderPoint)
        if (url.searchParams.get('role') === 'excluded')
          return { ...cohort, data: [] }
        if (url.searchParams.get('role') === 'numerator') {
          expect(url.searchParams.get('task_type')).toBe('Story')
          expect(url.searchParams.get('size_label')).toBe('M')
          return { ...cohort, data: [matchingTask] }
        }
        return url.searchParams.has('cursor')
          ? { ...cohort, data: [matchingTask] }
          : { ...cohort, data: [], next_cursor: 'second-page' }
      },
      extraRead: taskReads,
    })
    await chooseOption(
      await screen.findByLabelText('Дата кросс-показателей'),
      /^2 окт\. 2026\b/u,
    )
    fireEvent.click(await screen.findByRole('link', { name: taskTitle }))
    await screen.findByRole('heading', { name: /Перенести отчёт/u })
    expect(currentSearch().get('revision_id')).toBe(revisionId)
    fireEvent.click(screen.getByRole('link', { name: 'Назад' }))
    await waitFor(() => {
      expect(screen.getByRole('link', { name: taskTitle })).toBeVisible()
    })
    expect(currentSearch().get('revision_id')).toBe(revisionId)
    expect(currentSearch().get('task_type')).toBe('Story')
    expect(screen.getByLabelText('Дата кросс-показателей')).toHaveTextContent(
      /^2 окт\. 2026\b/u,
    )

    fireEvent.click(screen.getByRole('button', { name: /50\s*%/u }))
    expect(
      (
        await screen.findByRole('link', { name: 'Открыть когорту точки' })
      ).getAttribute('href'),
    ).toContain(revisionId)
    fireEvent.click(screen.getByRole('link', { name: 'Открыть когорту точки' }))
    const next = await screen.findByRole('button', {
      name: 'Следующая страница',
    })
    await waitFor(() => {
      expect(next).toBeEnabled()
    })
    fireEvent.click(next)
    const card = await screen.findByRole('link', {
      name: 'Карточка задачи CORE-15',
    })
    expect(
      screen.getByRole('link', { name: 'CORE-15 · Перенести отчёт' }),
    ).toHaveAttribute('href', taskReference.source_url)
    card.focus()
    expect(card).toHaveFocus()
    fireEvent.click(card, { detail: 0 })
    await screen.findByRole('heading', { name: /Перенести отчёт/u })
    await act(() => router.navigate(-1))
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Карточка задачи CORE-15' }),
      ).toBeVisible()
    })
    expect(screen.getByText(/Страница 2/u)).toBeInTheDocument()
    await chooseOption(
      screen.getByRole('combobox', { name: 'Роль в формуле' }),
      'Исключено',
    )
    expect(await screen.findByText(/Страница 1/u)).toBeInTheDocument()
  })

  it('opens the task card next to Jira Cloud and returns to the work-age table', async () => {
    mount({
      read: () =>
        jsonResponse({
          ...report(),
          metrics: [metric('T14', 172800, { estimator: 'p50' })],
        }),
      readCohort: () => ({
        ...cohort,
        data: [{ ...matchingTask, value: 172800 }],
      }),
      extraRead: taskReads,
    })
    const age = within(
      await screen.findByRole('table', { name: 'Возраст задач в работе' }),
    )
    expect(
      age.getByRole('link', { name: 'Открыть в Jira Cloud' }),
    ).toHaveAttribute('href', taskReference.source_url)
    fireEvent.click(age.getByRole('link', { name: taskReference.display_key }))
    await screen.findByRole('heading', { name: /Перенести отчёт/u })
    fireEvent.click(screen.getByRole('link', { name: 'Назад' }))
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: taskReference.display_key }),
      ).toBeVisible()
    })
  })

  it('merges both review groups from the first pages of two projects by wait time', async () => {
    const fetchQueue = vi.fn((url: URL) => {
      expect(url.searchParams.get('sort')).toBe('-wait')
      expect(url.searchParams.has('cursor')).toBe(false)
      const kind = url.searchParams.get('review_wait')
      if (kind !== 'no_reviewer' && kind !== 'awaiting_first_response')
        throw new Error('Expected a review group')
      const isCore = url.searchParams.get('project_id') === project.id
      const entry: Schemas['MergeRequest'] = {
        ...mergeRequest,
        id: isCore ? mergeRequest.id : '0193a5b0-b0b0-7000-8000-000000000002',
        title: isCore ? 'Короткое ожидание' : 'Долгое ожидание',
        review_wait: {
          ...mergeRequest.review_wait,
          kind,
          wait_seconds: isCore ? 7200 : 172800,
        },
      }
      return jsonResponse({
        data: [
          entry,
          {
            ...mergeRequest,
            id: '0193a5b0-b0b0-7000-8000-000000000003',
            title: 'Назначение неизвестно',
          },
        ],
        next_cursor: 'ignored',
        access_limited: false,
        access_notes: [],
      } satisfies Schemas['MergeRequestPage'])
    })
    mount({
      user: {
        ...multiProjectUser,
        actions: [...currentUser.actions, 'mr.read'],
      },
      extraRead: (url) =>
        url.pathname === '/api/v1/merge-requests' ? fetchQueue(url) : undefined,
    })
    const queue = within(
      await screen.findByRole('region', { name: 'Очередь MR команды' }),
    )
    for (const name of ['Нет ревьюера', 'Нет первого ответа человека']) {
      const table = await queue.findByRole('table', { name })
      const rows = within(table).getAllByRole('rowheader')
      expect(rows.map((row) => row.textContent)).toEqual([
        '!42 Долгое ожидание',
        '!42 Короткое ожидание',
      ])
      const delivery = within(table).getByRole('link', {
        name: otherProject.name,
      })
      expect(delivery.getAttribute('href')).toContain(
        'project_id=' + otherProject.id,
      )
      expect(
        within(table).getAllByRole('link', { name: 'Открыть в GitLab' }),
      ).toHaveLength(2)
    }
    expect(
      fetchQueue.mock.calls
        .map(([url]) => url.searchParams.get('project_id'))
        .sort(),
    ).toEqual([project.id, project.id, otherProject.id, otherProject.id].sort())
  })
})

const technicalRatio = {
  unit: 'ratio',
  numerator: 1,
  denominator: 4,
  n: 6,
  missing_count: 2,
} satisfies Partial<Schemas['MetricValue']>

function technicalMetric(
  id: string,
  signal: string,
  overrides: Partial<Schemas['MetricValue']> = {},
): Schemas['MetricSeries'] {
  return {
    ...metric(id, 0.25, {
      estimator: signal,
      value: { ...technicalRatio, ...overrides },
    }),
    group: { signal },
  }
}

const mrReference = {
  kind: 'merge_request',
  id: mergeRequest.id,
  display_key: '!42',
  title: 'Проверки текущего head',
  source_url: null,
} satisfies Schemas['ObjectRef']

const technicalMatch = {
  ...matchingTask,
  value: null,
  reason_code: 'warning',
  signals: ['new_code', 'docs_violation'],
  basis: [mrReference],
} satisfies Schemas['CohortItem']

const technicalWarningTitle =
  'Задачи с актуальными техническими предупреждениями'
const technicalWarning = () =>
  screen.findByRole('region', { name: technicalWarningTitle })
const technicalReport = (...metrics: Schemas['MetricSeries'][]) =>
  jsonResponse({ ...report(), metrics } satisfies Schemas['TeamReport'])

const summary = {
  id: '0193a5b0-d0d0-7000-8000-000000000003',
  merge_request_id: mergeRequest.id,
  revision_no: 3,
  head_sha: 'a'.repeat(40),
  base_sha: null,
  built_at: null,
  status: 'ready',
  pipeline_state: 'complete',
  stale_reason: null,
  access_limited: false,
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
  items: [],
  not_evaluated: [],
} satisfies Schemas['MergeRequestSummary']

describe('UI-20 technical checks', () => {
  it('reads the revision ratio with unknowns and opens the same point in UI-23', async () => {
    const { router, fetcher } = mount({
      path: reportUrl + '&min_task_age_seconds=86400&over_target=true',
      read: () => technicalReport(technicalMetric('X03', 'warning')),
      readCohort: () => ({ ...cohort, data: [technicalMatch] }),
    })
    const card = within(await technicalWarning())
    const value = card.getByRole('button', { name: /25\s*%/u })
    expect(card.getByText('Числитель').nextElementSibling).toHaveTextContent(
      /^1$/u,
    )
    expect(card.getByText('Знаменатель').nextElementSibling).toHaveTextContent(
      /^4$/u,
    )
    expect(
      card.getByText('С неизвестным состоянием').nextElementSibling,
    ).toHaveTextContent(/^2$/u)

    value.focus()
    fireEvent.click(value, { detail: 0 })
    await screen.findByRole('heading', { name: 'Когорта точки' })
    expect(router.state.location.pathname).toContain(
      `/${revisionId}/metrics/X03/points/`,
    )
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/cohort\?.*estimator=warning.*min_task_age_seconds=86400.*over_target=true/u,
        ),
        expect.anything(),
      )
    })
    expect(
      await screen.findByText(/Числитель: 1. Знаменатель: 4/u),
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Вернуться к отчёту' }),
      { detail: 0 },
    )
    await waitFor(async () => {
      expect(
        within(await technicalWarning()).getByRole('button', {
          name: /25\s*%/u,
        }),
      ).toBeVisible()
    })
  })

  it('возвращает из паспорта через когорту к исходной записи отчёта', async () => {
    const { router } = mount({
      path: reportUrl + '&min_task_age_seconds=86400&over_target=true',
      read: () => technicalReport(technicalMetric('X03', 'warning')),
    })
    const card = within(await technicalWarning())
    const reportLocation = router.state.location
    fireEvent.click(card.getByRole('button', { name: /25\s*%/u }))
    await screen.findByRole('heading', { name: 'Когорта точки' })
    const cohortLocation = router.state.location
    fireEvent.click(screen.getByText('Паспорт показателя'))
    await screen.findByRole('heading', { name: 'Паспорт показателя' })
    fireEvent.click(await screen.findByText('Открыть когорту точки'))
    await screen.findByRole('heading', { name: 'Когорта точки' })
    expect(router.state.location).toEqual(cohortLocation)

    fireEvent.click(screen.getByText('Паспорт показателя'))
    await screen.findByRole('heading', { name: 'Паспорт показателя' })
    fireEvent.click(screen.getByText('Вернуться к отчёту'))
    await reportReady()
    expect(router.state.location).toEqual(reportLocation)
  })

  it('сохраняет возврат к исходному отчёту после открытия актуальной ревизии паспорта', async () => {
    const series = technicalMetric('X03', 'warning')
    const { router } = mount({
      path: reportUrl + '&revision_id=' + oldRevisionId,
      read: (url) =>
        jsonResponse({
          ...report(url.searchParams.get('revision_id') ?? oldRevisionId),
          metrics: [series],
        }),
      readRevision: (id) => ({
        ...revision(id),
        status: id === oldRevisionId ? 'superseded' : 'published',
      }),
      extraRead: (url) =>
        url.pathname === '/api/v1/series/' + seriesId + '/data'
          ? jsonResponse({
              series_id: seriesId,
              revision: report().revision,
              metrics: [series],
              access_limited: false,
              access_notes: [],
            } satisfies Schemas['SeriesData'])
          : undefined,
    })
    const card = within(await technicalWarning())
    const reportLocation = router.state.location
    fireEvent.click(card.getByRole('button', { name: /25\s*%/u }))
    await screen.findByRole('heading', { name: 'Когорта точки' })
    fireEvent.click(screen.getByText('Паспорт показателя'))
    fireEvent.click(
      await screen.findByRole('link', { name: 'Открыть актуальную ревизию' }),
    )
    fireEvent.click(await screen.findByText('Открыть когорту точки'))
    await screen.findByRole('heading', { name: 'Когорта точки' })
    expect(router.state.location.pathname).toContain(
      '/' + revisionId + '/metrics/',
    )
    fireEvent.click(screen.getByText('Вернуться к отчёту'))
    await reportReady()
    expect(router.state.location).toEqual(reportLocation)
  })

  it('shows an empty cohort and suppresses percentages with no denominator', async () => {
    mount({
      read: () =>
        technicalReport(
          technicalMetric('X03', 'warning', {
            numerator: null,
            denominator: 0,
          }),
        ),
      readCohort: () => ({ ...cohort, data: [] }),
    })
    const card = within(await technicalWarning())
    expect(card.queryByRole('button', { name: /%/u })).not.toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Не рассчитано' })).toBeVisible()
    fireEvent.click(card.getByRole('button', { name: 'Задачи когорты' }))
    expect(
      await screen.findByText('В доступной когорте совпадений нет.'),
    ).toBeVisible()
  })

  it('keeps the selected missing-report estimator and lists linked tasks for pipeline rows', async () => {
    const { fetcher } = mount({
      path: reportUrl + '&task_type=Story&size_label=M',
      read: () =>
        technicalReport(
          technicalMetric('X04', 'caveat'),
          technicalMetric('X04', 'missing_report'),
        ),
      readCohort: () => ({
        ...cohort,
        data: [
          {
            ...technicalMatch,
            object: {
              kind: 'pipeline',
              id: '0193a5b0-a9a9-7000-8000-000000000003',
              display_key: '#21',
              title: null,
              source_url: null,
            },
            signals: [
              'missing_report',
              'fail_to_pass',
              'ci_passed_after_retry',
            ],
            basis: [taskReference, mrReference],
          },
        ],
      }),
    })
    const card = within(
      await screen.findByRole('region', {
        name: 'Успешные pipeline с оговорками',
      }),
    )
    await chooseOption(
      card.getByRole('combobox', { name: 'Признак' }),
      'Пропущен ожидаемый отчёт',
    )
    fireEvent.click(card.getByRole('button', { name: 'Задачи когорты' }))
    const row = await screen.findByRole('row', { name: /CORE-15.*!42.*#21/u })
    expect(
      within(row).getByText('Пропущен ожидаемый отчёт, Fail → pass'),
    ).toBeVisible()
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringMatching(
        /metric_id=X04.*estimator=missing_report.*task_type=Story.*size_label=M.*role=numerator/u,
      ),
      expect.anything(),
    )
  })

  it('shows a chain gap from its contribution and shows confirmed fixes as a count', async () => {
    mount({
      read: () =>
        technicalReport(
          technicalMetric('X05', 'current_head_ci'),
          technicalMetric('X06', 'code:resolved', { unit: 'count', value: 3 }),
        ),
      readCohort: () => ({
        ...cohort,
        data: [
          {
            ...technicalMatch,
            role: 'denominator',
            reason_code: 'current_head_ci_missing',
          },
          { ...technicalMatch, item_no: 1 },
        ],
      }),
    })
    const chain = within(
      await screen.findByRole('region', {
        name: 'Полнота цепочки от задачи до проверок',
      }),
    )
    expect(chain.getByText('CI на текущем head')).toBeVisible()
    fireEvent.click(chain.getByRole('button', { name: 'Задачи с разрывами' }))
    const table = await screen.findByRole('table', {
      name: 'Разрывы выбранного шага',
    })
    expect(within(table).getByText('Нет CI на текущем head')).toBeVisible()
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    const fixes = within(
      screen.getByRole('region', {
        name: 'Подтверждённый результат исправления в MR',
      }),
    )
    expect(fixes.getByRole('button', { name: '3 шт.' })).toBeVisible()
  })

  it.each(['task', 'MR'] as const)(
    'restores the pinned report, cohort and focus after opening %s',
    async (destination) => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
      const row = technicalMetric('X03', 'warning')
      const point = row.points[0]
      if (!point) throw new Error('Expected a technical warning point')
      const { router, currentSearch } = mount({
        path: reportUrl + '&task_type=Story&size_label=M',
        user: {
          ...currentUser,
          actions: [...new Set([...currentUser.actions, 'mr.read'])],
        },
        read: (url) =>
          jsonResponse({
            ...report(url.searchParams.get('revision_id') ?? revisionId),
            metrics: [
              {
                ...row,
                points: [point, { ...point, point_start: olderPoint }],
              },
            ],
          } satisfies Schemas['TeamReport']),
        readCohort: (url) => {
          expect(url.searchParams.get('point_start')).toBe(olderPoint)
          return { ...cohort, data: [technicalMatch] }
        },
        extraRead: (url) =>
          url.pathname === `/api/v1/merge-requests/${mergeRequest.id}/summary`
            ? jsonResponse(summary)
            : taskReads(url),
      })
      const card = within(await technicalWarning())
      await chooseOption(
        screen.getByRole('combobox', {
          name: 'Начало интервала технических показателей',
        }),
        /^2 окт\. 2026\b/u,
      )
      fireEvent.click(card.getByRole('button', { name: 'Задачи когорты' }))
      const name =
        destination === 'task' ? taskTitle : '!42 Проверки текущего head'
      const opener = await screen.findByRole('link', { name })
      opener.focus()
      fireEvent.click(opener, { detail: 0 })
      if (destination === 'task') {
        await screen.findByRole('heading', { name: /Перенести отчёт/u })
        expect(router.state.location.pathname).toBe(`/tasks/${taskId}`)
        expect(currentSearch().get('revision_id')).toBe(revisionId)
        fireEvent.click(screen.getByRole('link', { name: 'Назад' }), {
          detail: 0,
        })
      } else {
        await screen.findByRole('heading', { name: /Сводка MR/u })
        expect(router.state.location.pathname).toBe(
          `/merge-requests/${mergeRequest.id}/summary`,
        )
        fireEvent.click(await screen.findByRole('button', { name: 'Назад' }), {
          detail: 0,
        })
      }
      await waitFor(() => {
        expect(screen.getByRole('link', { name })).toBeVisible()
      })
      expect(currentSearch().get('revision_id')).toBe(revisionId)
      expect(currentSearch().get('task_type')).toBe('Story')
      expect(currentSearch().get('size_label')).toBe('M')
      expect(currentSearch().get('technical_point')).toBe(olderPoint)
    },
  )

  it('shows only visible cohort evidence and omits navigation without MR access', async () => {
    mount({
      read: () => technicalReport(technicalMetric('X03', 'warning')),
      readCohort: () => ({
        ...cohort,
        access_limited: true,
        data: [
          {
            ...technicalMatch,
            signals: ['new_code'],
            basis: [],
          },
        ],
      }),
    })
    const card = within(await technicalWarning())
    fireEvent.click(card.getByRole('button', { name: 'Задачи когорты' }))
    const row = await screen.findByRole('row', { name: /CORE-15/u })
    expect(within(row).getByText('Новые находки в коде')).toBeVisible()
    expect(within(row).getByText('Нет доступных MR')).toBeVisible()
    expect(within(row).queryByText(/безопасност/u)).not.toBeInTheDocument()
    expect(within(row).getAllByRole('link')).toHaveLength(1)
  })

  it.each([
    [
      'X04',
      'missing_report',
      'Успешные pipeline с оговорками',
      'pipeline',
      '#21',
    ],
    [
      'X06',
      'code:resolved',
      'Подтверждённый результат исправления в MR',
      'merge_request',
      '!42',
    ],
  ] as const)(
    'opens the unknown task type group for %s inline and by value',
    async (metricId, estimator, title, kind, displayKey) => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
      const unknown = technicalMetric(
        metricId,
        estimator,
        kind === 'merge_request' ? { unit: 'count', value: 1 } : {},
      )
      const valueName = kind === 'merge_request' ? '1 шт.' : /25\s*%/u
      const known = {
        ...unknown,
        group: { signal: estimator, task_type: 'Story' },
      }
      const { currentSearch } = mount({
        path: reportUrl + '&group_by=task_type&size_label=M',
        user: {
          ...currentUser,
          actions: [...new Set([...currentUser.actions, 'mr.read'])],
        },
        read: () => technicalReport(known, unknown),
        readCohort: (url) => {
          expect(url.pathname).toBe(`/api/v1/revisions/${revisionId}/cohort`)
          expect(url.searchParams.get('metric_id')).toBe(metricId)
          expect(url.searchParams.get('point_start')).toBe(pointStart)
          expect(url.searchParams.get('estimator')).toBe(estimator)
          expect(url.searchParams.get('task_type')).toBe('')
          expect(url.searchParams.get('size_label')).toBe('M')
          return {
            ...cohort,
            data: [
              {
                ...technicalMatch,
                object: { ...mrReference, kind, display_key: displayKey },
                basis:
                  kind === 'pipeline'
                    ? [taskReference, mrReference]
                    : [taskReference],
              },
            ],
          }
        },
      })
      const card = within(await screen.findByRole('region', { name: title }))
      const select = card.getByRole('combobox', { name: 'Признак' })
      await chooseOption(select, /Тип неизвестен/u)
      const selectedSeries = JSON.stringify([
        metricId,
        estimator,
        { signal: estimator },
      ])
      await waitFor(() => {
        expect(currentSearch().get(`technical_series_${metricId}`)).toBe(
          selectedSeries,
        )
      })
      fireEvent.click(card.getByRole('button', { name: 'Задачи когорты' }), {
        detail: 0,
      })
      const table = within(
        await screen.findByRole('table', {
          name: 'Совпадения в когорте точки',
        }),
      )
      expect(table.getByRole('link', { name: taskTitle })).toBeVisible()
      expect(table.getByRole('link', { name: /!42/u })).toBeVisible()

      const value = within(
        screen.getByRole('region', { name: title }),
      ).getByRole('button', { name: valueName })
      value.focus()
      fireEvent.click(value, { detail: 0 })
      const objects = within(
        await screen.findByRole('region', { name: 'Объекты точки' }),
      )
      expect(
        await objects.findByText(new RegExp(displayKey, 'u')),
      ).toBeVisible()
      expect(currentSearch().get('group_by')).toBe('task_type')
      expect(currentSearch().get('group_value')).toBe('')
      fireEvent.click(
        screen.getByRole('button', { name: 'Вернуться к отчёту' }),
        {
          detail: 0,
        },
      )
      await waitFor(() => {
        const restored = within(screen.getByRole('region', { name: title }))
        expect(restored.getByRole('button', { name: valueName })).toBeVisible()
        expect(
          restored.getByRole('combobox', { name: 'Признак' }),
        ).toHaveTextContent('Тип неизвестен')
      })
    },
  )

  it('never combines a late old cohort with values from a new revision', async () => {
    let releaseOld: ((value: Response) => void) | undefined
    const pending = new Promise<Response>((resolve) => {
      releaseOld = resolve
    })
    const { router, fetcher } = mount({
      path: reportUrl + '&revision_id=' + oldRevisionId,
      read: (url) => {
        const id = url.searchParams.get('revision_id') ?? revisionId
        return jsonResponse({
          ...report(id),
          metrics: [
            technicalMetric('X03', 'warning', {
              value: id === oldRevisionId ? 0.25 : 0.5,
              numerator: id === oldRevisionId ? 1 : 2,
            }),
          ],
        } satisfies Schemas['TeamReport'])
      },
      extraRead: (url) =>
        url.pathname === `/api/v1/revisions/${oldRevisionId}/cohort`
          ? pending
          : undefined,
      readCohort: () => ({ ...cohort, data: [] }),
    })
    fireEvent.click(
      within(await technicalWarning()).getByRole('button', {
        name: 'Задачи когорты',
      }),
    )
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining(`/revisions/${oldRevisionId}/cohort`),
        expect.anything(),
      )
    })
    const next = new URLSearchParams(router.state.location.search)
    next.set('revision_id', revisionId)
    await act(() => router.navigate({ search: next.toString() }))
    await screen.findByText('В доступной когорте совпадений нет.')
    await act(() => {
      releaseOld?.(jsonResponse({ ...cohort, data: [technicalMatch] }))
      return pending
    })
    expect(
      within(await technicalWarning()).getByRole('button', { name: /50\s*%/u }),
    ).toBeVisible()
    expect(screen.queryByText(taskTitle)).not.toBeInTheDocument()
  })
})
