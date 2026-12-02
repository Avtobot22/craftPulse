import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { activityPeriod, operationsLink } from '../model/operations'
import { ProjectActivity } from './project-activity'

afterEach(cleanup)

it('opens the same period for each nonzero build outcome', async () => {
  const project = '0193a5b0-5555-7000-8000-000000000001'
  const period = activityPeriod(8, new Date().toISOString().slice(0, 10))
  const fetcher = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      jsonResponse({
        data: [],
        next_cursor: null,
        access_notes: [],
        access_limited: false,
        history_from: null,
        activity: [
          {
            start: period.from,
            tasks: 0,
            merge_requests: 0,
            documents: 0,
            ci: 54,
            finished_runs: { success: 47, canceled: 4, skipped: 2, unknown: 1 },
          },
        ],
      }),
    ),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ProjectActivity
          api={new ApiClient(fetcher)}
          project={project}
          link={operationsLink(project)}
          canReadCI
        />
      </QueryClientProvider>
    </MemoryRouter>,
  )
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
  expect(within(panel).getByText('С ошибкой')).toBeVisible()
  expect(
    within(panel).queryByRole('link', { name: 'С ошибкой: 0' }),
  ).not.toBeInTheDocument()
  expect(within(panel).queryByText('Другой исход')).not.toBeInTheDocument()
})
