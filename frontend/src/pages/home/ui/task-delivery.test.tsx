import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { TaskDelivery } from './task-delivery'

const project = '0193a5b0-f000-7000-8000-000000000003'
const team = '0193a5b0-f000-7000-8000-000000000004'

function ref(
  kind: string,
  id: string,
  display_key: string,
  title: string | null,
) {
  return { kind, id, display_key, title, source_url: null }
}

it('opens each accessible link and distinguishes an unconfirmed link from restricted data', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      data: [],
      next_cursor: null,
      access_limited: true,
      access_notes: [],
      delivery_paths: {
        from: '2026-09-03T10:00:00Z',
        as_of: '2026-12-02T10:00:00Z',
        sample_limit: 12,
        scan_limited: false,
        debt_unavailable: 1,
        debt_history: [
          {
            merge_request_id: 'mr0',
            head_sha: 'def',
            merged_at: '2026-09-10T12:00:00Z',
            introduced: 4,
            resolved: 1,
            tasks: [ref('task', 'task1', 'PAYS-129', 'Проверить возврат')],
          },
          {
            merge_request_id: 'mr1',
            head_sha: 'abc',
            merged_at: '2026-10-10T12:00:00Z',
            introduced: 1,
            resolved: 6,
            tasks: [
              ref('task', 'task1', 'PAYS-129', 'Проверить возврат'),
              ref('task', 'task4', 'PAY-132', 'Расчёт'),
            ],
          },
        ],
        access_limited: true,
        rows: [
          {
            task: ref('task', 'task1', 'PAYS-129', 'Проверить возврат'),
            provider: 'universal',
            mr_state: 'confirmed',
            ci_state: 'confirmed',
            mr: {
              object: ref(
                'merge_request',
                'mr1',
                '!18',
                'Показать причину задержки',
              ),
              head_sha: 'abc',
            },
            pipeline: {
              object: ref('ci_run', 'run1', '#82', null),
              outcome: 'success',
            },
          },
          {
            task: ref('task', 'task2', 'PAY-130', 'Задача из Jira'),
            provider: 'jira_cloud',
            mr_state: 'not_confirmed',
            ci_state: 'not_confirmed',
          },
          {
            task: ref('task', 'task3', 'PAY-131', 'Ограниченная цепочка'),
            provider: 'jira_cloud',
            mr_state: 'unavailable',
            ci_state: 'unavailable',
          },
        ],
      },
    }),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TaskDelivery
          api={new ApiClient(fetcher)}
          project={project}
          team={team}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  try {
    const table = await screen.findByRole('table', {
      name: 'Задачи, MR и проверки',
    })
    const debt = within(
      screen.getByRole('region', { name: 'Технический долг по задачам' }),
    )
    expect(debt.getByText('Баланс -2')).toBeVisible()
    expect(debt.getByText('Изменение -5')).toBeVisible()
    expect(debt.getByText(/Слияний без сравнения · 1/u)).toBeVisible()
    expect(debt.getByRole('link', { name: /PAY-132/u })).toBeVisible()
    fireEvent.click(debt.getByRole('button', { name: 'Предыдущее слияние' }))
    expect(debt.getByText('Изменение +3')).toBeVisible()
    expect(
      debt.getByRole('link', { name: 'Сводка MR' }).getAttribute('href'),
    ).toContain('head_sha=def')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[0]).toContain(
      `project_id=${project}&team_id=${team}&delivery_paths=true&limit=1`,
    )
    expect(screen.getByText('Универсальный импорт')).toBeVisible()
    expect(screen.getAllByText('Jira Cloud')).toHaveLength(2)
    expect(screen.getByText(/Права в источниках/u)).toBeVisible()
    const scoped = `project_id=${project}&team_id=${team}`
    expect(
      within(table).getByRole('link', { name: 'PAYS-129 · Проверить возврат' }),
    ).toHaveAttribute('href', `/tasks/task1?${scoped}`)
    expect(
      within(table).getByRole('link', {
        name: '!18 · Показать причину задержки',
      }),
    ).toHaveAttribute(
      'href',
      `/merge-requests/mr1/summary?head_sha=abc&${scoped}`,
    )
    expect(
      within(table).getByRole('link', { name: /Сборка #82 · /u }),
    ).toHaveAttribute('href', `/pipelines/run1?${scoped}`)
    expect(within(table).getByText('Связь с MR не подтверждена')).toBeVisible()
    expect(within(table).getByText('Данные о MR недоступны')).toBeVisible()
    expect(
      within(table).getByText('Данные о проверке недоступны'),
    ).toBeVisible()
  } finally {
    view.unmount()
    client.clear()
  }
})
