import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter, MemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { FindingRuleBreakdown } from '@/entities/finding'
import { getFinding } from '@/shared/api'
import type { components } from '@/shared/api'
import { deferred } from '../../../test/deferred'
import {
  acceptedDetail,
  acceptedFinding,
  componentId,
  findingProfile,
  restrictedFinding,
  secretDetail,
  secretFinding,
} from '../../../test/finding-fixtures'
import {
  currentUser,
  jsonResponse,
  problem,
  problemResponse,
  projects,
  services,
  teams,
} from '../../../test/fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
const apiPath = '/api/v1/findings'
const project = projects.data[0]
const service = services.data[0]
if (!project || !service)
  throw new Error('Expected project and service fixtures')
const projectId = project.id
const serviceId = service.id
const cleanups: (() => void)[] = []
const cursor = 'next+/='

beforeAll(() => {
  const prototype = HTMLDialogElement.prototype
  if (typeof prototype.showModal === 'function') return
  Object.defineProperties(prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '')
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute('open')
      },
    },
  })
})

function page(
  data: Schema['Finding'][],
  next_cursor: string | null = null,
  access_limited = false,
) {
  return jsonResponse({
    data,
    next_cursor,
    access_limited,
    access_notes: [],
  } satisfies Schema['FindingPage'])
}

function mount(
  path: string,
  respond?: (url: URL) => Response | Promise<Response> | undefined,
) {
  const fetcher = vi.fn<typeof fetch>().mockImplementation((input) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    const response = respond?.(url)
    if (response) return Promise.resolve(response)
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(
          jsonResponse({
            ...currentUser,
            areas: { ...currentUser.areas, services: services.data },
            actions: [
              'session.read',
              'findings.read',
              'mr.read',
              'ci.read',
              'exceptions.manage',
            ],
          } satisfies Schema['CurrentUser']),
        )
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case '/api/v1/projects':
        return Promise.resolve(jsonResponse(projects))
      case apiPath:
        return Promise.resolve(page([secretFinding]))
      case `${apiPath}/${secretFinding.id}`:
        return Promise.resolve(jsonResponse(secretDetail))
      case `${apiPath}/${acceptedFinding.id}`:
        return Promise.resolve(jsonResponse(acceptedDetail))
      default:
        throw new Error(`Unexpected request: ${url.pathname}`)
    }
  })
  vi.spyOn(window, 'scrollTo').mockReturnValue(undefined)
  const runtime = createAppRuntime(fetcher)
  const router = createMemoryRouter(createAppRoutes(runtime), {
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
  return { fetcher, router, runtime }
}

afterEach(() => {
  for (const clean of cleanups.splice(0)) clean()
  localStorage.clear()
})

async function chooseOption(trigger: HTMLElement, name: string | RegExp) {
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('option', { name }))
}

it('переходит из распределения в точный отбор по двум параметрам правила', async () => {
  const view = render(
    <MemoryRouter>
      <FindingRuleBreakdown
        context={new URLSearchParams({ project_id: projectId })}
        accessLimited
        breakdown={{
          groups: [
            {
              producer: 'ruff',
              rule_id: 'F401',
              finding_kind: 'code',
              open_count: 2,
              affected_files: 1,
            },
            {
              producer: 'other-analyzer',
              rule_id: 'F401',
              finding_kind: 'code',
              open_count: 1,
            },
          ],
          total_groups: 2,
          unattributed_findings: 0,
        }}
      />
    </MemoryRouter>,
  )
  const table = within(
    screen.getByRole('table', { name: 'Правила с открытыми замечаниями' }),
  )
  const rows = table.getAllByRole('row')
  expect(rows).toHaveLength(3)
  expect(rows[1]).toHaveTextContent('Ruff')
  expect(rows[2]).toHaveTextContent('Пути неполные')
  const target = table
    .getAllByRole('link', { name: 'Неиспользуемый импорт Python' })[0]
    ?.getAttribute('href')
  if (!target) throw new Error('Expected the rule drilldown link')
  expect(
    new URL(target, 'https://craftpulse.test').searchParams.get('producer'),
  ).toBe('ruff')
  view.unmount()

  const sample = {
    ...secretFinding,
    finding_kind: 'code',
    rule_id: 'F401',
  } satisfies Schema['Finding']
  const { router } = mount(target, (url) => {
    if (url.pathname === apiPath)
      return page(
        url.searchParams.get('producer') === 'ruff' &&
          url.searchParams.get('rule_id') === 'F401' &&
          url.searchParams.get('open_only') === 'true'
          ? [sample]
          : [],
      )
    if (url.pathname === `/api/v1/projects/${projectId}/baselines`)
      return jsonResponse({ data: [] } satisfies Schema['BaselineList'])
    return undefined
  })
  expect(
    await screen.findByRole('link', { name: 'Неиспользуемый импорт Python' }),
  ).toBeVisible()
  expect(
    screen.getByText('F401, Ruff, Открытые и впервые замеченные'),
  ).toBeVisible()
  fireEvent.click(
    screen.getByRole('button', { name: 'Снять отбор по правилу' }),
  )
  await waitFor(() => {
    const search = new URLSearchParams(router.state.location.search)
    expect(search.get('project_id')).toBe(projectId)
    expect(search.has('producer')).toBe(false)
    expect(search.has('open_only')).toBe(false)
  })
})

it('показывает правило, строки и метаданные отчёта секрета, исключая всё основание', async () => {
  const value = 'synthetic-value-for-test'
  mount(`/findings/${secretFinding.id}`, (url) =>
    url.pathname === `${apiPath}/${secretFinding.id}`
      ? jsonResponse({
          ...secretDetail,
          evidence: { ...secretDetail.evidence, payload: value },
        } satisfies Schema['FindingDetail'])
      : undefined,
  )

  expect(await screen.findByText(secretFinding.rule_id)).toBeVisible()
  expect(screen.getByText('deploy/config.yaml:12-14')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'deploy/config.yaml:12-14' }),
  ).toBeNull()
  expect(screen.queryByText(/Уверенность/u)).toBeNull()
  expect(screen.getByText('Версия сопоставления: 2')).toBeVisible()
  for (const text of [
    'gitleaks',
    '8.28.0',
    findingProfile,
    'Штатный профиль',
    'r2026.11',
    'Полный',
  ]) {
    expect(screen.getByText(text)).toBeVisible()
  }
  expect(screen.getByLabelText(secretDetail.report.sha)).toBeVisible()
  expect(document.body.innerHTML).not.toContain(value)
  expect(document.body.innerHTML).not.toContain('3f9c2a7b')
  expect(document.body.innerHTML).not.toContain('[REDACTED]')
  expect(screen.queryByRole('link', { name: 'Оформить исключение' })).toBeNull()
})

it('показывает правило и уровень Ruff, конкретное исправление и запуск на коммите отчёта', async () => {
  const finding = {
    ...secretFinding,
    finding_kind: 'code',
    rule_id: 'F401',
    severity: { native: 'error', mapped: null, mapping_version: null },
    location: {
      path: 'checks-fixture/python_validation.py',
      line_start: 2,
      line_end: 2,
    },
  } satisfies Schema['Finding']
  const run = '0193a5b0-d1d1-7000-8000-000000000001'
  const source =
    'https://gitlab.example/payments/-/blob/abc/checks-fixture/python_validation.py#L2'
  mount(`/findings?project_id=${projectId}`, (url) => {
    if (url.pathname === apiPath) return page([finding])
    if (url.pathname === `${apiPath}/${finding.id}`)
      return jsonResponse({
        ...secretDetail,
        ...finding,
        evidence: {
          remediation: 'Удалите лишний импорт и повторите проверку Python.',
        },
        source_url: source,
        report: {
          ...secretDetail.report,
          producer: 'ruff',
          profile_id: 'python-default',
          pipeline_id: run,
        },
      } satisfies Schema['FindingDetail'])
    return undefined
  })

  const link = await screen.findByRole('link', {
    name: 'Неиспользуемый импорт Python',
  })
  expect(screen.getByText('F401')).toBeVisible()
  expect(screen.getByText('Ошибка')).toBeVisible()
  expect(
    within(screen.getByRole('table', { name: 'Находки' })).queryByText(
      'Неизвестно',
    ),
  ).toBeNull()
  fireEvent.click(link)
  expect(await screen.findByText(/Удалите лишний импорт/u)).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'checks-fixture/python_validation.py:2' }),
  ).toHaveAttribute('href', source)
  expect(
    screen.getByRole('link', { name: 'Открыть запуск CI на этом коммите' }),
  ).toHaveAttribute('href', `/pipelines/${run}?project_id=${projectId}`)
})

it('показывает принятую находку, срок исключения и ссылки на разрешённые действия', async () => {
  mount(`/findings/${acceptedFinding.id}`)

  expect(
    await screen.findByText('Состояние: Принята (принят риск)'),
  ).toBeVisible()
  expect(screen.queryByText('Состояние: Исправлена')).toBeNull()
  expect(screen.getByText('Действует, Срок:', { exact: false })).toBeVisible()
  expect(screen.getByText(/09\.12\.2026/u)).toHaveAttribute(
    'datetime',
    acceptedDetail.exceptions[0]?.expires_at,
  )
  expect(
    screen.getByRole('link', { name: 'Оформить исключение' }),
  ).toHaveAttribute('href', `/findings/${acceptedFinding.id}/exception`)
  expect(
    screen.getByRole('link', { name: 'Решение ревьюера' }),
  ).toHaveAttribute(
    'href',
    `/exceptions?finding_id=${acceptedFinding.id}&state=pending`,
  )
  expect(
    screen.getByRole('link', { name: 'Причины изменения результата' }),
  ).toHaveAttribute(
    'href',
    `/components/${componentId}/comparison?head_sha=${acceptedDetail.report.sha}&analysis_kind=sast`,
  )
})

it('показывает очищенное основание и внешний триаж со ссылкой на источник', async () => {
  mount(`/findings/${acceptedFinding.id}`)

  expect(await screen.findByText('SQL-запрос собран из строк')).toBeVisible()
  const triage = screen.getByRole('heading', {
    name: 'Внешний триаж',
  }).parentElement
  if (!triage) throw new Error('Expected triage section')
  expect(within(triage).getByText(/Ложное срабатывание/u)).toBeVisible()
  expect(
    within(triage).getByRole('link', { name: 'SonarQube' }),
  ).toHaveAttribute('href', acceptedDetail.external_triage[0]?.source_url)
  expect(within(triage).queryByRole('button')).toBeNull()
})

it('применяет фильтры и сортировку через URL, сбрасывая входной курсор', async () => {
  const { router, fetcher } = mount(
    '/findings?org_slug=example&cursor=old',
    (url) =>
      url.pathname.endsWith('/baselines')
        ? jsonResponse({
            data: [],
            components: [
              {
                id: componentId,
                path_prefix: 'payments-api',
                service_id: serviceId,
              },
            ],
            access_limited: false,
            access_notes: [],
          })
        : undefined,
  )
  await screen.findByRole('link', { name: secretFinding.rule_id })
  fireEvent.click(screen.getByRole('button', { name: /Область просмотра/u }))
  const scope = within(
    await screen.findByRole('dialog', { name: 'Выбор области' }),
  )
  await chooseOption(
    scope.getByRole('combobox', { name: 'Проект' }),
    project.name,
  )
  await chooseOption(
    scope.getByRole('combobox', { name: 'Сервис' }),
    service.name,
  )
  fireEvent.click(scope.getByRole('button', { name: 'Закрыть' }))
  const form = screen.getByRole('form', { name: 'Фильтры находок' })
  fireEvent.click(
    within(form).getByRole('button', {
      name: 'Показать дополнительные фильтры',
    }),
  )
  for (const [name, option] of [
    ['Вид', 'Безопасность'],
    ['Состояние', 'Принята (принят риск)'],
    ['Серьёзность craftPulse', 'Высокая'],
    ['Сортировка', 'Сначала новые'],
    ['Компонент', /payments-api/u],
  ] as const) {
    await chooseOption(within(form).getByRole('combobox', { name }), option)
  }
  fireEvent.click(within(form).getByRole('button', { name: 'Применить' }), {
    detail: 0,
  })

  const expected = {
    finding_kind: 'security',
    state: 'accepted_risk',
    severity: 'high',
    sort: '-first_seen_at',
    project_id: projectId,
    component_id: componentId,
    service_id: serviceId,
  }
  await waitFor(() => {
    expect(
      Object.fromEntries(new URLSearchParams(router.state.location.search)),
    ).toEqual({
      org_slug: 'example',
      ...expected,
    })
    expect(
      fetcher.mock.calls.some(([input]) => {
        if (typeof input !== 'string') return false
        const url = new URL(input, 'https://craftpulse.test')
        return (
          url.pathname === apiPath &&
          Array.from(url.searchParams).length ===
            Object.keys(expected).length &&
          Object.entries(expected).every(
            ([key, value]) => url.searchParams.get(key) === value,
          )
        )
      }),
    ).toBe(true)
  })
})

it('повторяет загрузку и возвращает вторую страницу с выбранным видом', async () => {
  let attempts = 0
  const initial = `/findings?finding_kind=security&sort=-first_seen_at&project_id=${projectId}`
  const { router, fetcher, runtime } = mount(initial, (url) => {
    if (url.pathname === `${apiPath}/${restrictedFinding.id}`)
      return jsonResponse({
        ...acceptedDetail,
        ...restrictedFinding,
      } satisfies Schema['FindingDetail'])
    if (url.pathname !== apiPath) return undefined
    if (url.searchParams.get('cursor') !== cursor)
      return page([acceptedFinding], cursor)
    attempts += 1
    return attempts === 1
      ? problemResponse('service_unavailable', 503)
      : page([restrictedFinding], cursor, true)
  })

  expect(
    await screen.findByRole('link', { name: acceptedFinding.rule_id }),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Ещё' }), { detail: 0 })
  expect(
    await screen.findByText('Не удалось загрузить следующие находки'),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: acceptedFinding.rule_id }),
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }), {
    detail: 0,
  })
  const row = await screen.findByRole('link', {
    name: restrictedFinding.rule_id,
  })
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Ещё' })).toBeNull()
  expect(
    fetcher.mock.calls.some(
      ([input]) =>
        typeof input === 'string' && input.includes('cursor=next%2B%2F%3D'),
    ),
  ).toBe(true)
  row.focus()
  fireEvent.click(row, { detail: 0 })
  await screen.findByText('Состояние: Принята (принят риск)')
  runtime.queryClient.removeQueries({ queryKey: ['findings', 'pages'] })
  await act(() => router.navigate(-1))
  const restored = await screen.findByRole('link', {
    name: restrictedFinding.rule_id,
  })
  await waitFor(() => {
    expect(restored).toBeVisible()
  })
  expect(router.state.location.search).toBe(initial.slice('/findings'.length))
  const filters = screen.getByRole('form', { name: 'Фильтры находок' })
  expect(
    within(filters).getByRole('combobox', { name: 'Вид' }),
  ).toHaveTextContent('Безопасность')
})

it('скрывает кэш списка при возврате, пока запрос проверяет доступ к находкам', async () => {
  const response = deferred<Response>()
  const recheck = vi.fn(() => response.promise)
  let revoked = false
  const { router } = mount('/findings', (url) => {
    if (url.pathname !== apiPath) return undefined
    return revoked ? recheck() : page([secretFinding, acceptedFinding])
  })

  fireEvent.click(
    await screen.findByRole('link', { name: secretFinding.rule_id }),
  )
  await screen.findByRole('heading', { name: 'Карточка находки', level: 1 })
  await screen.findByText('deploy/config.yaml:12-14')
  revoked = true
  await act(() => router.navigate(-1))

  await waitFor(() => {
    expect(recheck).toHaveBeenCalledTimes(1)
  })
  expect(screen.getByRole('region', { name: 'Загрузка' })).toBeVisible()
  expect(screen.queryByText(secretFinding.rule_id)).toBeNull()
  expect(screen.queryByText('deploy/config.yaml:12-14')).toBeNull()

  response.resolve(page([acceptedFinding], null, true))
  expect(
    await screen.findByRole('link', { name: acceptedFinding.rule_id }),
  ).toBeVisible()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  expect(screen.queryByText(secretFinding.rule_id)).toBeNull()
  expect(screen.queryByText('deploy/config.yaml:12-14')).toBeNull()
})

it('открывает исходную находку SonarQube по ключу из показанного отчёта', async () => {
  const source =
    'https://sonar.example/project/issues?id=orders&open=I-3&issues=I-3'
  mount('/findings/' + restrictedFinding.id, (url) => {
    if (url.pathname === apiPath + '/' + restrictedFinding.id)
      return jsonResponse({
        ...acceptedDetail,
        ...restrictedFinding,
        report: { ...acceptedDetail.report, producer: 'sonarqube' },
        source_url: source,
      })
    return undefined
  })
  expect(
    await screen.findByRole('link', { name: 'Открыть находку в SonarQube' }),
  ).toHaveAttribute('href', source)
})

it('открывает исходный файл по SHA и строке из карточки отфильтрованной находки', async () => {
  const source = `https://gitlab.example/team/billing/-/blob/${acceptedDetail.report.sha}/services/billing/repo.go#L88`
  const { router } = mount('/findings?finding_kind=security', (url) => {
    if (
      url.pathname === apiPath &&
      url.searchParams.get('finding_kind') === 'security'
    )
      return page([acceptedFinding])
    if (url.pathname === `${apiPath}/${acceptedFinding.id}`)
      return jsonResponse({
        ...acceptedDetail,
        source_url: source,
      } satisfies Schema['FindingDetail'])
    return undefined
  })

  const row = await screen.findByRole('link', { name: acceptedFinding.rule_id })
  row.focus()
  fireEvent.click(row, { detail: 0 })
  expect(
    await screen.findByRole('link', { name: 'services/billing/repo.go:88' }),
  ).toHaveAttribute('href', source)
  expect(new URLSearchParams(router.state.location.search).has('mr_id')).toBe(
    false,
  )
})

it('заменяет карточку находки с ответом 404 на UI-04 без старых или переданных в ошибке данных', async () => {
  let denied = false
  const { router, runtime } = mount(
    '/findings?finding_kind=security',
    (url) => {
      if (url.pathname === apiPath) return page([acceptedFinding])
      if (url.pathname === `${apiPath}/${acceptedFinding.id}` && denied) {
        return jsonResponse(
          {
            ...problem('not_found', 404),
            title: acceptedFinding.rule_id,
            detail: acceptedFinding.location.path,
          },
          404,
          { 'Content-Type': 'application/problem+json' },
        )
      }
      return undefined
    },
  )
  const row = await screen.findByRole('link', { name: acceptedFinding.rule_id })
  await runtime.queryClient.query(getFinding(runtime.api, acceptedFinding.id))
  denied = true

  row.focus()
  expect(row).toHaveFocus()
  fireEvent.click(row, { detail: 0 })
  expect(
    await screen.findByRole('heading', {
      name: 'Объект или область недоступны',
    }),
  ).toBeVisible()
  expect(router.state.location.pathname).toBe('/access-denied')
  expect(screen.queryByText(acceptedFinding.rule_id)).toBeNull()
  expect(screen.queryByText(/billing\/repo\.go/u)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'К списку' }), {
    detail: 0,
  })
  const restored = await screen.findByRole('link', {
    name: acceptedFinding.rule_id,
  })
  await waitFor(() => {
    expect(restored).toBeVisible()
  })
})

it('показывает историю в выбранном периоде и ведёт к находке', async () => {
  const { router } = mount(`/findings?project_id=${projectId}`, (url) => {
    if (
      url.pathname !== apiPath ||
      url.searchParams.get('history_days') !== '30'
    )
      return undefined
    return jsonResponse({
      data: [secretFinding],
      next_cursor: null,
      access_limited: false,
      access_notes: [],
      lifecycle: {
        period: { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' },
        metrics: [
          {
            metric_id: 'S31',
            estimator: 'p90',
            group: 'secret/high',
            evidence: [
              { id: secretFinding.id, label: 'Доказательство из отчёта' },
            ],
            value: {
              state: 'ASSESSED',
              value: 86400,
              unit: 'seconds',
              numerator: null,
              denominator: null,
              n: 1,
              bound: null,
              low_sample: true,
              excluded_count: 0,
              missing_count: 0,
              reason_code: null,
            },
          },
        ],
      },
    } satisfies Schema['FindingPage'])
  })
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Показать дополнительные фильтры',
    }),
  )
  await chooseOption(
    await screen.findByRole('combobox', { name: 'Период истории' }),
    '30 дней',
  )
  const table = await screen.findByRole('table', {
    name: 'Показатели истории находок',
  })
  expect(
    within(table).getByText(/Возраст открытых находок безопасности, p90/),
  ).toBeVisible()
  fireEvent.click(within(table).getByText('Открыть находки'))
  fireEvent.click(
    within(table).getByRole('link', { name: 'Доказательство из отчёта' }),
  )
  await waitFor(() => {
    expect(router.state.location.pathname).toBe(`/findings/${secretFinding.id}`)
  })
})

it('записывает подтверждение для отчёта из карточки без закрытия находки', async () => {
  const path = `/findings/${secretFinding.id}`
  const { fetcher } = mount(path, (url) => {
    if (url.pathname === `${apiPath}/${secretFinding.id}/confirmation`) {
      return jsonResponse({
        id: acceptedFinding.id,
        report_id: secretDetail.report.id,
        occurred_at: '2026-12-01T15:00:00Z',
      } satisfies Schema['FindingConfirmation'])
    }
    if (url.pathname === `${apiPath}/${secretFinding.id}`) {
      return jsonResponse({
        ...secretDetail,
        actions: [...secretDetail.actions, 'confirm_finding'],
      } satisfies Schema['FindingDetail'])
    }
    return undefined
  })
  fireEvent.click(
    await screen.findByRole('button', { name: 'Подтвердить находку' }),
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Подтвердить находку',
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Подтвердить' }))
  await waitFor(() => {
    expect(
      screen.queryByRole('dialog', { name: 'Подтвердить находку' }),
    ).not.toBeInTheDocument()
  })
  expect(await screen.findByText(/^Находка подтверждена:/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Подтвердить находку' }),
  ).not.toBeInTheDocument()
  const request = fetcher.mock.calls.find(
    ([input]) => typeof input === 'string' && input.endsWith('/confirmation'),
  )?.[1]
  expect(request?.method).toBe('POST')
  if (typeof request?.body !== 'string') throw new Error('Expected a JSON body')
  expect(JSON.parse(request.body)).toEqual({
    report_id: secretDetail.report.id,
  })
})
