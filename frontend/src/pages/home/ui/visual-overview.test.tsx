import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import VisualOverview from './visual-overview'

it('retries an unavailable access check and only suggests account links for restricted data', async () => {
  const page = (code: string) =>
    Response.json({
      data: [],
      next_cursor: null,
      access_limited: true,
      access_notes: [{ code }],
    })
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(page('access_check_unavailable'))
    .mockResolvedValueOnce(page('restricted_by_access'))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VisualOverview
          api={new ApiClient(fetcher)}
          project="project"
          team="team"
          actions={['tasks.read', 'profile.manage']}
          visible={['flow']}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  try {
    const retry = await screen.findByRole('button', { name: 'Повторить' })
    expect(screen.queryByText('Проверить привязки')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Нет доступных цепочек задач.'),
    ).not.toBeInTheDocument()
    fireEvent.click(retry)
    expect(
      await screen.findByRole('link', { name: 'Проверить привязки' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Повторить' }),
    ).not.toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    client.clear()
  }
})

it('loads the weekly build chart without waiting for task history', async () => {
  const fetcher = vi.fn<typeof fetch>((input) => {
    const url = new URL(
      input instanceof Request ? input.url : input,
      'https://test.local',
    )
    if (!url.pathname.endsWith('/timeline')) {
      return Promise.resolve(new Response(null, { status: 404 }))
    }
    expect(url.searchParams.get('object_kind')).toBe('pipeline')
    expect(url.searchParams.get('activity')).toBe('true')
    return Promise.resolve(
      Response.json({
        data: [],
        next_cursor: null,
        access_limited: false,
        access_notes: [],
        history_from: null,
        activity: [
          {
            start: url.searchParams.get('from'),
            tasks: 0,
            merge_requests: 0,
            documents: 0,
            ci: 10,
            finished_runs: { success: 8, failed: 2 },
          },
        ],
      }),
    )
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VisualOverview
          api={new ApiClient(fetcher)}
          project="project"
          team="team"
          actions={['tasks.read', 'ci.read']}
          visible={['delivery']}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  try {
    expect(
      await screen.findByText(/с ошибкой из 10 завершённых/),
    ).toBeInTheDocument()
    expect(screen.getByText('Ошибки 2')).toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})
