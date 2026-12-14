import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { TaskAging } from './task-aging'

it('links the visible age cells and columns to the same scoped snapshot', async () => {
  const project = '0193a5b0-f000-7000-8000-000000000003'
  const team = '0193a5b0-f000-7000-8000-000000000004'
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      data: [],
      next_cursor: null,
      access_limited: true,
      access_notes: [],
      work_aging: {
        as_of: '2026-12-02T10:00:00Z',
        snapshot: 'opaque-snapshot',
        in_progress: 8,
        incomplete_collection: true,
        cells: [
          { stage: 'active', band: 'days_30_plus', count: 2 },
          { stage: 'blocked', band: 'days_30_plus', count: 5 },
          { stage: 'wait', band: 'unknown', count: 1 },
        ],
        unmapped_statuses: [{ name: 'Pending confirmation', count: 3 }],
      },
    }),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const api = new ApiClient(fetcher)
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TaskAging api={api} project={project} team={team} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  try {
    const table = await screen.findByRole('table', {
      name: 'Возраст незавершённых задач по стадиям',
    })
    expect(fetcher.mock.calls[0]?.[0]).toContain(
      `project_id=${project}&team_id=${team}&work_aging=true&limit=1`,
    )
    expect(screen.getByText(/Права в источниках/u)).toBeVisible()
    expect(screen.getByText(/Полнота сбора/u)).toBeVisible()
    const scoped = {
      project_id: project,
      team_id: team,
      aging_snapshot: 'opaque-snapshot',
    }
    function linkQuery(link: HTMLElement) {
      return Object.fromEntries(
        new URL(link.getAttribute('href') ?? '', 'https://craftpulse.test')
          .searchParams,
      )
    }
    const cell = within(table).getByRole('link', {
      name: /Заблокирована\. 30 дней и больше\. Задач: 5/u,
    })
    expect(linkQuery(cell)).toEqual({
      ...scoped,
      aging_stage: 'blocked',
      age_band: 'days_30_plus',
    })
    expect(
      linkQuery(
        within(table).getByRole('link', {
          name: /30 дней и больше\. Все стадии, задач: 7/u,
        }),
      ),
    ).toEqual({ ...scoped, age_band: 'days_30_plus' })
    expect(
      linkQuery(
        within(table).getByRole('link', {
          name: /Ожидает\. Начало неизвестно\. Задач: 1/u,
        }),
      ),
    ).toEqual({ ...scoped, aging_stage: 'wait', age_band: 'unknown' })
    fireEvent.click(screen.getByText('Задач без сопоставленного статуса 3'))
    expect(screen.getByText('Pending confirmation (3)')).toBeVisible()
    expect(
      linkQuery(
        screen.getByRole('link', {
          name: /Открыть задачи с несопоставленными статусами/u,
        }),
      ),
    ).toEqual({ ...scoped, aging_stage: 'unknown' })
  } finally {
    view.unmount()
    client.clear()
  }
})
