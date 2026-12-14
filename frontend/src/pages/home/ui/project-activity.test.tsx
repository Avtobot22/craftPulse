import { ThemeProvider } from '@gravity-ui/uikit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { VisualMode } from '@/shared/lib/visual-mode'
import { ApiClient } from '@/shared/api'
import type { ProjectTimelinePageData } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { activityPeriod, operationsLink, weekMs } from '../model/operations'
import { ProjectActivity } from './project-activity'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const project = '0193a5b0-5555-7000-8000-000000000001'

function mount(
  activity: NonNullable<ProjectTimelinePageData['activity']>,
  accessNotes: ProjectTimelinePageData['access_notes'] = [],
  visual = false,
) {
  const fetcher = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      jsonResponse({
        data: [],
        next_cursor: null,
        access_notes: accessNotes,
        access_limited: accessNotes.length > 0,
        history_from: null,
        activity,
      }),
    ),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <ThemeProvider theme="light">
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <VisualMode value={visual}>
            <ProjectActivity
              api={new ApiClient(fetcher)}
              project={project}
              link={operationsLink(project)}
              canReadCI
            />
          </VisualMode>
        </QueryClientProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

it('opens the same period for each nonzero build outcome', async () => {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  mount([
    {
      start: period.from,
      tasks: 0,
      merge_requests: 0,
      documents: 0,
      ci: 54,
      finished_runs: { success: 47, canceled: 4, skipped: 2, unknown: 1 },
    },
  ])
  const heading = await screen.findByRole('heading', {
    name: 'Исходы сборок за период',
  })
  const panel = heading.closest('section')
  if (!panel) throw new Error('Missing build outcomes panel')
  for (const [label, outcome] of [
    ['Успешно: 47', 'success'],
    ['Отменено: 4', 'canceled'],
    ['Пропущено: 2', 'skipped'],
    ['Источник не сообщил исход: 1', 'unknown'],
  ] as const) {
    const url = new URL(
      within(panel).getByRole('link', { name: label }).getAttribute('href') ??
        '',
      'https://craftpulse.test',
    )
    expect(url.pathname).toBe('/timeline')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ...period,
      project_id: project,
      object_kind: 'pipeline',
      pipeline_outcome: outcome,
    })
  }
  expect(within(panel).getAllByText('С ошибкой')[0]).toBeVisible()
  expect(
    within(panel).queryByRole('link', { name: 'С ошибкой: 0' }),
  ).not.toBeInTheDocument()
  expect(within(panel).queryByText('Другой исход')).not.toBeInTheDocument()
})

it('switches scale and keeps zero, full and partial weeks in the keyboard table', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T13:00:00Z'))
  const period = activityPeriod(8, '2026-12-02')
  const failedWeek = new Date(Date.parse(period.from) + weekMs).toISOString()
  const partialWeek = '2026-11-30T00:00:00.000Z'
  mount(
    Array.from({ length: 8 }, (_, index) => {
      const finished_runs =
        index === 1
          ? { failed: 2, success: 2 }
          : index === 7
            ? { canceled: 4, success: 4 }
            : {}
      return {
        start: new Date(Date.parse(period.from) + index * weekMs).toISOString(),
        tasks: 0,
        merge_requests: 0,
        documents: 0,
        ci: 0,
        finished_runs,
      }
    }),
  )

  const chart = await screen.findByRole('figure', {
    name: 'Число завершённых сборок',
  })
  expect(screen.queryByText(/UTC/u)).not.toBeInTheDocument()
  const weeks = within(chart).getByRole('list', { name: 'Исходы по неделям' })
  expect(within(weeks).getAllByRole('listitem')).toHaveLength(8)
  expect(
    within(chart).getByRole('link', { name: /С ошибкой: 2 из 4/u })
      .parentElement,
  ).toHaveStyle({ width: '50%' })
  const canceled = within(chart).getByRole('link', {
    name: /неполная неделя. Отменено: 4 из 8/u,
  })
  expect(canceled).toHaveAttribute(
    'href',
    expect.stringContaining('pipeline_outcome=canceled'),
  )

  fireEvent.click(screen.getByRole('button', { name: 'Доля' }))
  expect(screen.getByRole('button', { name: 'Доля' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(
    screen.getByRole('figure', { name: 'Доля от завершённых сборок' }),
  ).toBeVisible()
  expect(
    within(chart).getByRole('link', { name: /С ошибкой: 2 из 4/u })
      .parentElement,
  ).toHaveStyle({ width: '100%' })
  expect(
    screen.getByText('Для недель без сборок доля не определяется.'),
  ).toBeVisible()

  fireEvent.click(screen.getByText('Таблица по неделям'))
  const table = within(
    screen.getByRole('table', { name: 'Доля сборок по неделям' }),
  )
  expect(table.getAllByRole('row')).toHaveLength(9)
  expect(table.getAllByText('—')).toHaveLength(30)
  const failureLink = table.getByRole('link', { name: /С ошибкой: 2 из 4/u })
  expect(failureLink).toHaveTextContent(/50\s*%/u)
  const urls = [
    [
      failureLink,
      failedWeek,
      new Date(Date.parse(failedWeek) + weekMs).toISOString(),
      'failed',
    ],
    [
      table.getByRole('link', { name: /Отменено: 4 из 8/u }),
      partialWeek,
      period.to,
      'canceled',
    ],
  ] as const
  for (const [link, from, to, outcome] of urls) {
    const url = new URL(
      link.getAttribute('href') ?? '',
      'https://craftpulse.test',
    )
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from,
      to,
      project_id: project,
      object_kind: 'pipeline',
      pipeline_outcome: outcome,
    })
  }
})

it('distinguishes a GitHub-only month from a linked task zero', async () => {
  const { ProjectHistory } = await import('./project-history')
  const fetcher = vi.fn<typeof fetch>((input) => {
    const url = new URL(
      input instanceof Request ? input.url : input,
      'https://craftpulse.test',
    )
    const from = url.searchParams.get('from') ?? ''
    const hasEvents = from.startsWith('2025-12')
    const hasGitHubSource = from.startsWith('2026-01')
    const hasGitLabSource = from.startsWith('2026-02')
    const tracker = {
      connection_id: '0193a5b0-5555-7000-8000-000000000002',
      provider: 'jira_cloud',
      history_from: null,
      completeness: 'complete',
    }
    return Promise.resolve(
      jsonResponse({
        data: [],
        next_cursor: null,
        access_notes: [],
        access_limited: false,
        history_from: null,
        sources: hasGitLabSource
          ? [
              tracker,
              {
                ...tracker,
                connection_id: '0193a5b0-5555-7000-8000-000000000003',
                provider: 'gitlab',
              },
            ]
          : hasGitHubSource
            ? [{ ...tracker, provider: 'github' }]
            : [tracker],
        activity: [
          {
            start: from,
            tasks: hasEvents ? 4 : 0,
            merge_requests: hasGitHubSource ? 3 : 0,
            ci: hasGitHubSource ? 2 : 0,
            documents: hasGitHubSource ? 2 : 0,
          },
        ],
      }),
    )
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const api = new ApiClient(fetcher)
  const historyView = (actions: string[]) => (
    <ThemeProvider theme="light">
      <MemoryRouter
        initialEntries={[
          '/?history_end=2026-02&history_months=3#project-activity',
        ]}
      >
        <QueryClientProvider client={qc}>
          <ProjectHistory
            api={api}
            project={project}
            link={operationsLink(project)}
            actions={actions}
          />
        </QueryClientProvider>
      </MemoryRouter>
    </ThemeProvider>
  )
  const actions = ['tasks.read', 'docs.read', 'ci.read']
  const { rerender } = render(historyView(actions))
  const history = within(
    screen.getByRole('region', { name: 'История по месяцам' }),
  )
  await history.findByRole('link', { name: /События задач, дек.*, 4$/u })
  await history.findByRole('link', { name: /События задач, февр.*, 0$/u })
  expect(await history.findByText('Нет измерения')).toBeInTheDocument()
  expect(
    history.queryByRole('link', { name: /События задач, янв/u }),
  ).toBeNull()
  fireEvent.click(history.getByRole('button', { name: 'Документы' }))
  const documents = within(
    history.getByRole('group', { name: 'Документы по месяцам' }),
  )
  const doc = await documents.findByRole('link', {
    name: /Документы, янв.*, 2$/u,
  })
  expect(documents.getAllByText('Нет измерения')).toHaveLength(2)
  expect(documents.getAllByRole('link')).toEqual([doc])
  expect(history.getByRole('button', { name: /Ревью/ })).toBeDisabled()
  const url = new URL(doc.getAttribute('href') ?? '', 'https://craftpulse.test')
  expect(url.searchParams.get('from')).toBe('2026-01-01T00:00:00.000Z')
  expect(url.searchParams.get('to')).toBe('2026-02-01T00:00:00.000Z')
  expect(url.searchParams.get('object_kind')).toBe('document')
  fireEvent.click(history.getByRole('button', { name: 'Сборки и задания CI' }))
  const ci = within(
    history.getByRole('group', { name: 'Сборки и задания CI по месяцам' }),
  )
  expect(ci.getByText('Нет измерения')).toBeVisible()
  expect(
    ci.queryByRole('link', { name: /Сборки и задания CI, дек/u }),
  ).toBeNull()
  expect(
    ci.getByRole('link', { name: /Сборки и задания CI, янв.*, 2$/u }),
  ).toBeVisible()
  expect(
    ci.getByRole('link', { name: /Сборки и задания CI, февр.*, 0$/u }),
  ).toBeVisible()
  rerender(historyView([...actions, 'mr.read']))
  fireEvent.click(history.getByRole('button', { name: 'Ревью' }))
  const review = within(
    history.getByRole('group', { name: 'Ревью по месяцам' }),
  )
  expect(review.getByText('Нет измерения')).toBeVisible()
  expect(review.queryByRole('link', { name: /Ревью, дек/u })).toBeNull()
  expect(review.getByRole('link', { name: /Ревью, янв.*, 3$/u })).toBeVisible()
  const reviewZero = review.getByRole('link', { name: /Ревью, февр.*, 0$/u })
  const reviewUrl = new URL(
    reviewZero.getAttribute('href') ?? '',
    'https://craftpulse.test',
  )
  expect(reviewUrl.searchParams.get('from')).toBe('2026-02-01T00:00:00.000Z')
  expect(reviewUrl.searchParams.get('to')).toBe('2026-03-01T00:00:00.000Z')
  expect(reviewUrl.searchParams.get('object_kind')).toBe('merge_request')
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it.each([
  {
    series: 'tasks',
    label: 'События задач',
    action: 'tasks.read',
    provider: 'jira_cloud',
  },
  {
    series: 'merge_requests',
    label: 'Ревью',
    action: 'mr.read',
    provider: 'gitlab',
  },
  {
    series: 'ci',
    label: 'Сборки и задания CI',
    action: 'ci.read',
    provider: 'gitlab',
  },
])(
  'requires confirmed monthly coverage for a zero in $series',
  async ({ series, label, action, provider }) => {
    const { ProjectHistory } = await import('./project-history')
    const historyFrom = '2026-02-01T00:00:00Z'
    const api = new ApiClient((input) => {
      const url = new URL(
        input instanceof Request ? input.url : input,
        'https://craftpulse.test',
      )
      const from = url.searchParams.get('from') ?? ''
      const awaitingFirstCollection = from.startsWith('2026-02')
      const availableFrom = awaitingFirstCollection ? null : historyFrom
      return Promise.resolve(
        jsonResponse({
          data: [],
          next_cursor: null,
          access_notes: [],
          access_limited: false,
          history_from: availableFrom,
          sources: [
            {
              connection_id: '0193a5b0-5555-7000-8000-000000000002',
              provider,
              history_from: availableFrom,
              completeness: awaitingFirstCollection ? 'unknown' : 'complete',
            },
          ],
          activity: [
            {
              start: from,
              tasks: 0,
              merge_requests: 0,
              ci: 0,
              documents: 0,
              finished_runs: {},
            },
          ],
        }),
      )
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <ThemeProvider theme="light">
        <MemoryRouter
          initialEntries={[
            '/?history_end=2026-03&history_months=3&history_series=' + series,
          ]}
        >
          <QueryClientProvider client={client}>
            <ProjectHistory
              api={api}
              project={project}
              link={operationsLink(project)}
              actions={[action]}
            />
          </QueryClientProvider>
        </MemoryRouter>
      </ThemeProvider>,
    )
    const chart = within(
      screen.getByRole('group', { name: label + ' по месяцам' }),
    )
    for (const month of ['янв', 'февр']) {
      const point = await chart.findByTitle(
        new RegExp(label + ', ' + month + '.*, Нет измерения', 'u'),
      )
      expect(point).toHaveTextContent('Нет измерения')
      expect(
        chart.queryByRole('link', {
          name: new RegExp(label + ', ' + month, 'u'),
        }),
      ).toBeNull()
    }
    await chart.findByRole('link', {
      name: new RegExp(label + ', март.*, 0$', 'u'),
    })
  },
)

it('shows weekly task events and the distinct tasks they belong to', async () => {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  mount([
    {
      start: period.from,
      tasks: 1439,
      distinct_tasks: 240,
      ci: 0,
      documents: 0,
      merge_requests: 0,
    },
  ])
  expect(
    await screen.findByRole('link', { name: /событий 1439, задач 240/u }),
  ).toBeVisible()
})
it('withholds partial activity totals when source access could not be verified', async () => {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  mount(
    [
      {
        start: period.from,
        tasks: 447,
        distinct_tasks: 80,
        ci: 0,
        documents: 0,
        merge_requests: 0,
      },
    ],
    [{ code: 'access_check_unavailable' }],
  )
  const message = await screen.findByText(/Итог за период недоступен/u)
  const panel = message.closest('section')
  if (!panel) throw new Error('Missing activity panel')
  expect(within(panel).queryByText('447')).toBeNull()
  expect(within(panel).queryByRole('link')).toBeNull()
})

it('переключает недельные события и уникальные задачи, различая ноль и отсутствие данных', async () => {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  const week = {
    start: period.from,
    tasks: 1439,
    ci: 0,
    documents: 0,
    merge_requests: 0,
  }
  mount(
    [
      { ...week, distinct_tasks: 240 },
      {
        ...week,
        start: new Date(Date.parse(period.from) + weekMs).toISOString(),
        tasks: 0,
        distinct_tasks: 0,
      },
      {
        ...week,
        start: new Date(Date.parse(period.from) + 2 * weekMs).toISOString(),
      },
    ],
    [],
    true,
  )
  const chart = await screen.findByRole('group', {
    name: 'События задач по неделям',
  })
  const first = within(chart).getByRole('link', {
    name: /событий 1439, задач 240/u,
  })
  expect(first).toHaveTextContent(/1\s439/u)
  expect(first).not.toHaveTextContent('240')
  const href = first.getAttribute('href')
  fireEvent.click(screen.getByRole('radio', { name: 'Уникальные задачи' }))
  expect(first).toHaveTextContent('240')
  expect(first).not.toHaveTextContent(/1\s439/u)
  expect(first).toHaveAttribute('href', href)
  expect(within(chart).getByText('—')).toBeVisible()
  expect(within(chart).getByText('0')).toBeVisible()
  fireEvent.click(screen.getByRole('radio', { name: 'События' }))
  expect(first).toHaveTextContent(/1\s439/u)
})

it('раскрывает все исходы недели с иконками и ссылками, включая единичные сборки', async () => {
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  mount(
    [
      {
        start: period.from,
        tasks: 0,
        ci: 1000,
        documents: 0,
        merge_requests: 0,
        finished_runs: {
          success: 996,
          failed: 1,
          canceled: 1,
          skipped: 1,
          unknown: 1,
        },
      },
    ],
    [],
    true,
  )
  const chart = within(
    await screen.findByRole('figure', { name: 'Число завершённых сборок' }),
  )
  const date = chart.getByRole('button')
  fireEvent.click(date)
  const detail = chart.getByRole('group', { name: /Исходы за/u })
  expect(within(detail).getAllByRole('link')).toHaveLength(5)
  for (const link of within(detail).getAllByRole('link')) {
    expect(link.querySelector('svg')).toBeInTheDocument()
    expect(link).toHaveAttribute(
      'href',
      expect.stringContaining('pipeline_outcome='),
    )
  }
  expect(
    within(detail).getByRole('link', { name: /Пропущено/u }),
  ).toHaveTextContent(/1 · 0,1\s*%/u)
  fireEvent.click(date)
  expect(detail).not.toBeInTheDocument()
})
