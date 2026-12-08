import { ThemeProvider } from '@gravity-ui/uikit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, test, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { chooseOption } from '../../../../test/choose-option'
import { ProjectPlanning } from './project-planning'

test('shows the decision owner, deadline and saved choice from the queue', async () => {
  const item = {
    id: 'scenario',
    title: 'Как начать работы?',
    state: 'open',
    owner: { id: 'owner', name: 'Мария' },
    deadline: '2099-12-01T10:00:00Z',
    comparison: {
      slots: 1,
      options: [
        {
          key: 'goal_first',
          tasks: [{ id: 'task-1', key: 'PAY-1', title: 'Работа' }],
          deferred: [],
          goal_count: 1,
        },
        { key: 'unblock_first', tasks: [], deferred: [], goal_count: 0 },
      ],
      dependencies: [],
    },
    can_decide: true,
  }
  let chosen = false
  const fetcher = vi.fn<typeof fetch>((_, init) => {
    if (init?.method === 'PUT') {
      expect(init.body).toBe(JSON.stringify({ option: 'goal_first' }))
      chosen = true
    }
    const current = chosen
      ? {
          ...item,
          state: 'decided',
          can_decide: false,
          chosen_option: 'goal_first',
        }
      : item
    const response =
      init?.method === 'PUT'
        ? current
        : {
            can_manage: true,
            tasks_truncated: false,
            tasks: [],
            owners: [],
            items: [current],
          }
    return Promise.resolve(
      new Response(JSON.stringify(response), {
        headers: { 'Content-Type': 'application/json' },
      }),
    )
  })
  const api = new ApiClient(fetcher)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <ThemeProvider theme="light">
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ProjectPlanning api={api} projectId="project" mode="decisions" />
        </QueryClientProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )

  expect(await screen.findByText('Как начать работы?')).toBeVisible()
  expect(screen.getByText('Ответственный — Мария')).toBeVisible()
  expect(screen.getByText('Ждёт решения')).toBeVisible()
  expect(screen.getByText('Срок —', { exact: false })).toBeVisible()
  fireEvent.click(screen.getByText('Посмотреть варианты'))
  expect(screen.getByRole('link', { name: 'PAY-1 · Работа' })).toHaveAttribute(
    'href',
    '/tasks/task-1',
  )
  await chooseOption(
    screen.getByRole('combobox', { name: 'Какой вариант принять' }),
    'Сначала цель и приоритет',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Зафиксировать решение' }))
  expect(await screen.findByText('Решение принято')).toBeVisible()
  expect(
    screen.getByText('Выбран вариант «Сначала цель и приоритет»'),
  ).toBeVisible()
  await waitFor(() => {
    expect(
      screen.queryByRole('button', { name: 'Зафиксировать решение' }),
    ).not.toBeInTheDocument()
  })
})
