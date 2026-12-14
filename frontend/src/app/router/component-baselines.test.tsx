import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, expect, it, vi } from 'vitest'
import type { components } from '@/shared/api'
import {
  currentUser,
  jsonResponse,
  structure,
  teams,
} from '../../../test/fixtures'
import { chooseOption } from '../../../test/choose-option'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
const [component] = structure.components
const [project] = structure.projects
const [serviceFixture] = structure.services
if (!component || !project || !serviceFixture)
  throw new Error('Missing structure fixtures')
const projectId = project.id
const service = serviceFixture
const componentPath = `/components/overview/${component.id}`
const baselinesPath = `/checks/baselines/${projectId}`
const overviewRequest = `/api/v1/components/${component.id}/overview`
const baselineRequest = `/api/v1/projects/${projectId}/baselines`
const reportId = '0193a5b0-d4d4-7000-8000-000000000001'
const sha = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d'
const mr = '0193a5b0-b0b0-7000-8000-000000000001'
const head = '9f2c1e0d8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e'
const established = '2026-10-10T13:00:00Z'
const establishedContext = { from: '2026-10-01T00:00:00Z', to: established }
const pending = {
  component_id: component.id,
  component_path_prefix: component.path_prefix,
  language: '',
  analysis_kind: 'sca',
  state: 'pending',
  report_id: null,
  branch: 'main',
  sha: null,
  established_at: null,
  reason_code: 'full_run_missing',
} satisfies Schema['BaselineList']['data'][number]

const baselines = {
  components: [
    {
      id: component.id,
      service_id: service.id,
      path_prefix: component.path_prefix,
    },
  ],
  data: [
    pending,
    {
      ...pending,
      analysis_kind: 'sast',
      language: 'go',
      state: 'failed',
      reason_code: 'scan_failed',
    },
    {
      ...pending,
      analysis_kind: 'code',
      language: 'go',
      state: 'ready',
      report_id: reportId,
      sha,
      established_at: established,
      reason_code: null,
    },
  ],
} satisfies Schema['BaselineList']

const metric = {
  state: 'ASSESSED',
  value: 7,
  unit: 'count',
  numerator: null,
  denominator: null,
  n: null,
  bound: null,
  low_sample: false,
  excluded_count: 0,
  missing_count: 0,
  reason_code: null,
} satisfies Schema['MetricValue']

const empty = {
  component: { ...component, status: 'confirmed' },
  repository_name: 'Payments Reliability',
  facts_reason: 'code_report_missing',
  findings_by_state: [],
  facts: [],
  hotspots: [],
  access_limited: false,
  access_notes: [],
  redactions: [],
} satisfies Schema['ComponentOverview']

const overview = {
  ...empty,
  measured_functions: [
    {
      name: 'RefundReason',
      path: 'payment/refund.go',
      line_start: 7,
      line_end: 13,
      ccn: 12,
      nloc: 21,
      ccn_threshold: 10,
      nloc_threshold: 50,
      producer: 'lizard',
      sha: head,
      source_url:
        'https://gitlab.example/team/payments/-/blob/' +
        head +
        '/payment/refund.go#L7-13',
    },
  ],
  findings_by_state: [
    { finding_kind: 'code', state: 'open', count: metric },
    {
      finding_kind: 'code',
      state: 'accepted_risk',
      count: { ...metric, value: 1 },
    },
    {
      finding_kind: 'security',
      state: 'false_positive',
      count: { ...metric, value: 2 },
    },
  ],
  facts: [
    {
      metric_id: 'C05',
      producer: 'lizard',
      language: 'go',
      source: 'builtin',
      window: establishedContext,
      value: {
        ...metric,
        value: 0.07,
        unit: 'ratio',
        numerator: 7,
        denominator: 100,
      },
    },
    {
      metric_id: 'C05',
      producer: 'lizard-client',
      source: 'import',
      window: { ...establishedContext, from: '2026-10-02T00:00:00Z' },
      value: {
        ...metric,
        value: 0.26,
        unit: 'ratio',
        numerator: 26,
        denominator: 100,
      },
    },
    {
      metric_id: 'C09',
      source: 'builtin',
      window: establishedContext,
      value: {
        ...metric,
        state: 'NOT_EVALUATED',
        value: null,
        missing_count: 1,
        reason_code: 'report_missing',
      },
    },
  ],
  hotspots: [
    {
      path: 'future-feature.go',
      complexity: 55,
      churn: 12,
      authors_share: 0.5,
    },
  ],
  access_notes: [{ code: 'restricted_by_access' }],
} satisfies Schema['ComponentOverview']

it('показывает исходные коммиты отката и измерения выбранного окна', async () => {
  const base = '1'.repeat(40)
  const revert = '2'.repeat(40)
  const commitBase = 'https://gitlab.example/team/payments/-/commit/'
  mount(componentPath, {
    componentOverview: {
      ...empty,
      git_histories: [
        {
          sha: head,
          language: 'go',
          end: 1796083200,
          partial: false,
          commit_url: commitBase + head,
          rows: [
            {
              id: 'C18',
              measure: 'touches',
              days: 30,
              value: 8,
              samples: 3,
              missing: 0,
              evidence: [],
            },
            {
              id: 'C21',
              measure: 'coupled_pairs',
              days: 90,
              value: 1,
              samples: 5,
              missing: 0,
              evidence: [
                { path: 'payment/refunds.go', other_path: 'payment/retry.go' },
              ],
            },
          ],
          reverts: [
            { sha: revert, original: base, path: 'payment/refunds.go' },
          ],
        },
      ],
    },
  })
  const select = await screen.findByRole('combobox', {
    name: /Период до проверенной ревизии/,
  })
  expect(
    screen.getByText('Пары файлов, менявшиеся вместе от пяти раз'),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: /Исходное изменение/ }),
  ).toHaveAttribute('href', commitBase + base)
  expect(screen.getByRole('link', { name: /^Откат/ })).toHaveAttribute(
    'href',
    commitBase + revert,
  )
  expect(
    screen.getByText(/Связанного исправления в просмотренной истории пока нет/),
  ).toBeVisible()
  await chooseOption(select, '30 дней')
  expect(
    screen.getByText('Изменения файлов в основной линии истории'),
  ).toBeVisible()
  expect(
    screen.queryByText('Пары файлов, менявшиеся вместе от пяти раз'),
  ).toBeNull()
})

it('показывает два исходника одного дубликата и различает отсутствие измерения', async () => {
  const tree = 'https://gitlab.example/team/payments/-/tree/' + head
  const blob = 'https://gitlab.example/team/payments/-/blob/' + head
  mount(componentPath, {
    componentOverview: {
      ...empty,
      clone_reports: [
        {
          language: 'go',
          sha: head,
          state: 'observed',
          commit_url: tree,
          locations: [
            {
              path: 'payment/refunds.go',
              line_start: 4,
              line_end: 9,
              source_url: blob + '/payment/refunds.go#L4-9',
            },
            {
              path: 'payment/retry.go',
              line_start: 8,
              line_end: 13,
              source_url: blob + '/payment/retry.go#L8-13',
            },
          ],
        },
        {
          language: 'python',
          sha: head,
          state: 'no_analyzed_lines',
          locations: [],
        },
        {
          language: 'javascript',
          sha: head,
          state: 'no_duplicates',
          locations: [],
        },
      ],
    },
  })

  const section = within(
    await screen.findByRole('region', { name: 'Дублирование кода (jscpd)' }),
  )
  const pair = within(
    section.getByRole('table', { name: 'Дублирование кода (jscpd)' }),
  )
  expect(
    pair.getByRole('link', { name: 'payment/refunds.go:4-9' }),
  ).toHaveAttribute('href', blob + '/payment/refunds.go#L4-9')
  expect(
    pair.getByRole('link', { name: 'payment/retry.go:8-13' }),
  ).toHaveAttribute('href', blob + '/payment/retry.go#L8-13')
  expect(
    section.getByRole('link', { name: 'Открыть проверенный коммит' }),
  ).toHaveAttribute('href', tree)
  expect(
    section.getByText('В отчёте нет проанализированных строк.'),
  ).toBeVisible()
  expect(
    section.getByText('В проанализированных строках дубликаты не найдены.'),
  ).toBeVisible()
})

const cleanups: (() => void)[] = []
let nextHistoryKey = 0

function mount(
  path: string,
  {
    componentOverview = overview,
    loadBaselines = () => baselines,
  }: {
    componentOverview?: Schema['ComponentOverview']
    loadBaselines?: () => Schema['BaselineList']
  } = {},
) {
  const requests: URL[] = []
  const fetcher = vi.fn<typeof fetch>().mockImplementation((input) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    requests.push(url)
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(
          jsonResponse({
            ...currentUser,
            areas: { ...currentUser.areas, services: [service] },
            actions: [
              'session.read',
              'findings.read',
              'ci.read',
              'check_profiles.manage',
              'mr.read',
            ],
          } satisfies Schema['CurrentUser']),
        )
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case overviewRequest:
        return Promise.resolve(jsonResponse(componentOverview))
      case baselineRequest:
        return Promise.resolve(jsonResponse(loadBaselines()))
      case '/api/v1/findings':
        return Promise.resolve(
          jsonResponse({
            data: [],
            next_cursor: null,
            access_limited: false,
            access_notes: [],
          } satisfies Schema['FindingPage']),
        )
      default:
        throw new Error(`Unexpected request: ${url.pathname}`)
    }
  })
  vi.spyOn(window, 'scrollTo').mockReturnValue(undefined)
  const runtime = createAppRuntime(fetcher)
  const entry = new URL(path, 'https://craftpulse.test')
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: [
      {
        pathname: entry.pathname,
        search: entry.search,
        hash: entry.hash,
        key: `technical-test-${String(++nextHistoryKey)}`,
      },
    ],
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
  return { router, requests }
}

afterEach(() => {
  sessionStorage.clear()
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
})

it('сравнивает измеренные функции в пределах одного порога и отделяет отсутствие отчёта', async () => {
  const { requests } = mount(baselinesPath, {
    loadBaselines: () => ({
      ...baselines,
      component_complexity: [
        {
          component_id: component.id,
          component_path: component.path_prefix,
          repository_name: 'Payments Reliability',
          language: 'go',
          branch: 'main',
          state: 'measured',
          measured_functions: 28,
          functions_above_threshold: 0,
          ccn_threshold: 10,
          run_id: reportId,
        },
        {
          component_id: component.id,
          component_path: component.path_prefix,
          language: 'javascript',
          state: 'measured',
          measured_functions: 4,
          functions_above_threshold: 1,
          ccn_threshold: 8,
        },
        {
          component_id: reportId,
          component_path: 'docs',
          language: '',
          state: 'profile_missing',
        },
      ],
    }),
  })
  const chart = within(
    await screen.findByRole('figure', {
      name: 'Сложность функций по компонентам',
    }),
  )
  expect(chart.getByRole('heading', { name: 'Порог CCN 10' })).toBeVisible()
  expect(chart.getByRole('heading', { name: 'Порог CCN 8' })).toBeVisible()
  expect(chart.getByText('0 из 28')).toBeVisible()
  expect(chart.getByText('1 из 4')).toBeVisible()
  expect(
    chart.getByText('Штатный Lizard не настроен для компонента.'),
  ).toBeVisible()
  expect(chart.getByRole('link', { name: 'Прогон main' })).toHaveAttribute(
    'href',
    `/pipelines/${reportId}?project_id=${projectId}`,
  )
  expect(
    chart.getAllByRole('link', { name: component.path_prefix })[0],
  ).toHaveAttribute('href', `${componentPath}?project_id=${projectId}`)
  expect(
    requests
      .find(({ pathname }) => pathname === baselineRequest)
      ?.searchParams.get('include_component_complexity'),
  ).toBe('true')

  fireEvent.click(chart.getByRole('button', { name: 'Go' }))
  expect(chart.getByRole('button', { name: 'Go' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(chart.queryByRole('heading', { name: 'Порог CCN 8' })).toBeNull()
  expect(
    chart.queryByText('Штатный Lizard не настроен для компонента.'),
  ).toBeNull()
  fireEvent.click(chart.getByRole('button', { name: 'Все языки' }))
  expect(chart.getByRole('heading', { name: 'Порог CCN 8' })).toBeVisible()
})

it('показывает факты каждого источника со своим окном и состоянием доступа', async () => {
  mount(componentPath + '#classic')
  const facts = await screen.findByRole('region', { name: 'Структура кода' })
  const complexity = within(facts)
    .getByRole('heading', { name: 'Доля функций выше порога сложности' })
    .closest('li')
  const missing = within(facts)
    .getByRole('heading', { name: 'Группы дубликатов' })
    .closest('li')
  if (!complexity || !missing) throw new Error('Missing code facts')
  expect(
    within(complexity).getByRole('heading', {
      name: 'Доля функций выше порога сложности',
    }),
  ).toBeVisible()
  expect(within(complexity).getByText(/^7\s*%$/u)).toBeVisible()
  expect(within(complexity).getByText(/^26\s*%$/u)).toBeVisible()
  fireEvent.click(within(complexity).getByText('Источник и период'))
  const provenance = complexity.querySelector('details')
  if (!provenance) throw new Error('Missing provenance')
  expect(
    within(provenance).getByText(/Штатная проверка, lizard, go/u),
  ).toBeVisible()
  expect(
    within(provenance).getByText(/Импортированный отчёт, lizard-client/u),
  ).toBeVisible()
  expect(complexity.querySelector('time')).toHaveAttribute(
    'datetime',
    establishedContext.from,
  )
  expect(within(missing).getByText('Не измерено')).toBeVisible()
  expect(within(missing).getByText('Отчёт проверки отсутствует')).toBeVisible()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  expect(screen.getByText(component.id)).not.toBeVisible()
  expect(screen.getByText(service.name)).toBeVisible()
  expect(screen.getByText('Payments Reliability')).toBeVisible()
  expect(screen.getByText(component.path_prefix)).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'payment/refund.go:7-13' }),
  ).toHaveAttribute('href', overview.measured_functions[0]?.source_url)
  expect(screen.getByText('Порог превышен (lizard)')).toBeVisible()
  expect(screen.queryByText(/future-feature|горячие точки/u)).toBeNull()
})

it('показывает отсутствие отчётов без нулевых значений и отмечает redactions', async () => {
  mount(componentPath, {
    componentOverview: { ...empty, redactions: ['restricted_field'] },
  })
  const findings = await screen.findByRole('region', {
    name: 'Находки по видам и состояниям',
  })
  const facts = screen.getByRole('region', { name: 'Структура кода' })
  expect(within(findings).getByText(/нет доступных находок/u)).toBeVisible()
  expect(within(facts).getByText(/нужен полный отчёт/u)).toBeVisible()
  expect(within(findings).queryByRole('link')).toBeNull()
  expect(within(facts).queryByText(/^0/u)).toBeNull()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
})

it('сохраняет фильтры числа в UI-45 и восстанавливает фокус перед переходом в UI-52', async () => {
  const { router, requests } = mount(`${componentPath}?project_id=${projectId}`)
  const count = await screen.findByRole('link', {
    name: /7 шт.*Код, Открыта/u,
  })
  for (const [label, kind, state] of [
    ['Код, Открыта', 'code', 'open'],
    ['Код, Принята (принят риск)', 'code', 'accepted_risk'],
    [
      'Безопасность, Принята (ложное срабатывание)',
      'security',
      'false_positive',
    ],
  ]) {
    const links = within(
      screen.getByRole('region', { name: 'Находки по видам и состояниям' }),
    ).getAllByRole('link')
    const link = links.find((item) => item.textContent.includes(label ?? ''))
    if (!link) throw new Error(`Missing count link: ${label ?? ''}`)
    const target = new URL(
      link.getAttribute('href') ?? '',
      'https://craftpulse.test',
    )
    expect(target.pathname).toBe('/findings')
    expect(Object.fromEntries(target.searchParams)).toEqual({
      component_id: component.id,
      finding_kind: kind,
      state,
    })
  }
  expect(screen.getByText('C11')).not.toBeVisible()
  expect(screen.getByText('C26')).not.toBeVisible()
  expect(screen.getByText('S35')).not.toBeVisible()

  count.focus()
  expect(count).toHaveFocus()
  fireEvent.click(count)
  await screen.findByText('По фильтру находок нет')
  const findings = requests.find(
    ({ pathname }) => pathname === '/api/v1/findings',
  )
  expect(findings?.searchParams.get('component_id')).toBe(component.id)
  expect(findings?.searchParams.get('finding_kind')).toBe('code')
  expect(findings?.searchParams.get('state')).toBe('open')
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  const returnedCount = await screen.findByRole('link', {
    name: /7 шт.*Код, Открыта/u,
  })
  await waitFor(() => {
    expect(returnedCount).toBeVisible()
  })
  const main = screen.getByRole('main')
  expect(
    within(main).getByRole('link', { name: 'Матрица проверок' }),
  ).toHaveAttribute(
    'href',
    expect.stringContaining(`/checks/profile/${projectId}`),
  )
  expect(
    within(main).getByRole('link', { name: 'Причины изменения результата' }),
  ).toHaveAttribute(
    'href',
    expect.stringContaining(`/components/${component.id}/comparison`),
  )
  fireEvent.click(within(main).getByRole('link', { name: 'Базовые линии' }))
  expect(
    await screen.findByRole('table', { name: 'Матрица базовых линий' }),
  ).toBeVisible()
  expect(router.state.location.pathname).toBe(baselinesPath)
})

it('отдельно показывает pending и failed с причинами и открывает сведения о готовом отчёте', async () => {
  mount(`${baselinesPath}?mr_id=${mr}&head_sha=${head}&revision_no=2`)
  const table = await screen.findByRole('table', {
    name: 'Матрица базовых линий',
  })
  const [header, pendingRow, failedRow, readyRow] =
    within(table).getAllByRole('row')
  if (!header || !pendingRow || !failedRow || !readyRow)
    throw new Error('Missing baseline rows')
  expect(within(pendingRow).getByText('Ожидает отчёта')).toBeVisible()
  expect(
    within(pendingRow).getByText(/Нет полного прогона основной ветки/u),
  ).toBeVisible()
  expect(within(failedRow).getByText('Не удалось подготовить')).toBeVisible()
  expect(
    within(failedRow).getByText(/Проверка завершилась ошибкой/u),
  ).toBeVisible()
  for (const row of [pendingRow, failedRow]) {
    expect(within(row).queryByText('Готова')).toBeNull()
    expect(within(row).getByText('Нет отчёта')).toBeVisible()
    expect(
      within(row).queryByRole('link', { name: /Открыть отчёт/u }),
    ).toBeNull()
  }
  expect(within(readyRow).getByText('Готова')).toBeVisible()
  expect(within(readyRow).getByText('main')).toBeVisible()
  expect(within(readyRow).queryByLabelText(sha)).toBeNull()
  expect(
    within(readyRow).getByRole('link', { name: component.path_prefix }),
  ).toBeVisible()
  expect(readyRow.querySelector('time')).toHaveAttribute(
    'datetime',
    established,
  )
  const main = within(screen.getByRole('main'))
  expect(main.getByRole('link', { name: 'Открыть сводку MR' })).toHaveAttribute(
    'href',
    `/merge-requests/${mr}/summary?project_id=${projectId}&revision_no=2&head_sha=${head}`,
  )
  expect(main.getByRole('link', { name: 'Матрица проверок' })).toHaveAttribute(
    'href',
    expect.stringContaining(`/checks/profile/${projectId}`),
  )
  fireEvent.click(
    within(readyRow).getByRole('link', { name: /Открыть отчёт/u }),
  )
  expect(await screen.findByText(reportId)).not.toBeVisible()
  fireEvent.click(
    screen.getByText('Технические сведения', { selector: 'summary' }),
  )
  expect(screen.getByText(reportId)).toBeVisible()
  expect(screen.getByLabelText(sha)).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Отчёт базовой линии' }),
  ).toBeVisible()
})

it('перечитывает состояние базовой линии по запросу пользователя', async () => {
  let loads = 0
  mount(baselinesPath, {
    loadBaselines: () => (++loads === 1 ? { data: [pending] } : baselines),
  })
  expect(await screen.findByText('Ожидает отчёта')).toBeVisible()
  const refresh = screen.getByRole('button', { name: 'Обновить' })
  refresh.focus()
  fireEvent.click(refresh)
  expect(await screen.findByText('Готова')).toBeVisible()
  expect(refresh).toHaveFocus()
  expect(loads).toBe(2)
})

it('даёт выбрать подтверждённый компонент по пути до настройки матрицы', async () => {
  const { router } = mount('/components/overview?project_id=' + projectId, {
    loadBaselines: () => ({ ...baselines, data: [] }),
  })
  const choice = await screen.findByRole('link', {
    name: component.path_prefix,
  })
  fireEvent.click(choice)
  await waitFor(() => {
    expect(router.state.location.pathname).toBe(componentPath)
  })
})

it('для компонента без профиля предлагает проверенный код вместо пустых блоков', async () => {
  mount(componentPath + '?project_id=' + projectId, {
    componentOverview: { ...empty, facts_reason: 'code_profile_missing' },
    loadBaselines: () => ({
      ...baselines,
      components: [
        ...baselines.components,
        { id: reportId, path_prefix: 'backend', service_id: service.id },
      ],
      data: baselines.data.map((row) => ({ ...row, component_id: reportId })),
    }),
  })
  const link = await screen.findByRole('link', { name: 'backend' })
  expect(link).toHaveAttribute(
    'href',
    '/components/overview/' + reportId + '?project_id=' + projectId,
  )
  expect(screen.getByText(/анализ кода не настроен/)).toBeVisible()
  expect(screen.queryByText('История изменений Git')).toBeNull()
  expect(screen.queryByText('Дублирование кода (jscpd)')).toBeNull()
})

it('в новом виде сравнивает языки в одном срезе и сохраняет измерения при возврате в старый вид', async () => {
  const facts = (['python', 'go', 'javascript'] as const).flatMap(
    (language, i) => {
      const lines = [751, 110618, 683][i] ?? 0
      const tests = [12, 55436, 16][i] ?? 0
      const base = {
        language,
        producer: 'lizard',
        source: 'builtin',
        window: establishedContext,
      } as const
      return [
        {
          ...base,
          metric_id: 'C01',
          estimator: 'production',
          value: { ...metric, value: lines },
        },
        {
          ...base,
          metric_id: 'C01',
          estimator: 'test',
          value: { ...metric, value: tests },
        },
        {
          ...base,
          metric_id: 'C07',
          estimator: 'over_five',
          value: { ...metric, value: i === 2 ? 0 : 2, n: 77 },
        },
        {
          ...base,
          metric_id: 'C08',
          producer: 'jscpd',
          value: {
            ...metric,
            value: 50 / 665,
            numerator: 50,
            denominator: 665,
            unit: 'ratio',
          },
        },
        {
          ...base,
          metric_id: 'C09',
          producer: 'jscpd',
          value: { ...metric, value: i + 1 },
        },
      ]
    },
  )
  mount(componentPath, { componentOverview: { ...empty, facts } })
  const section = within(
    await screen.findByRole('region', { name: 'Структура кода' }),
  )
  const volume = within(
    section.getByRole('table', { name: 'Объём проанализированного кода' }),
  )
  expect(volume.getAllByRole('row')).toHaveLength(4)
  expect(volume.getByText(/^166\s054$/u)).toBeVisible()
  expect(volume.getByText(/^33,38\s*%$/u)).toBeVisible()
  expect(section.getByText('0 из 77 функций')).toBeVisible()
  const duplicates = within(
    section.getByRole('table', { name: 'Дублирование' }),
  )
  expect(duplicates.getAllByText('50 из 665 строк')).toHaveLength(3)
  expect(section.getAllByRole('img').length).toBeGreaterThan(0)
  fireEvent.click(section.getByRole('button', { name: 'Только числа' }))
  expect(section.queryByRole('img')).toBeNull()
  fireEvent.click(section.getByRole('button', { name: 'Go' }))
  expect(volume.getAllByRole('row')).toHaveLength(2)
  expect(duplicates.queryByText('Python')).toBeNull()
  fireEvent.click(
    within(
      section.getByRole('region', { name: 'Объём проанализированного кода' }),
    ).getByText('Источник и период'),
  )
  expect(
    section
      .getAllByText(/Штатная проверка · lizard/)
      .some((el) => el.closest('details')?.open),
  ).toBe(true)
  fireEvent.click(screen.getByText('Старый вид'))
  expect(
    (
      await section.findAllByText(/Штатная проверка, lizard, python/u, {
        selector: 'dd',
      })
    )[0],
  ).toBeVisible()
})
