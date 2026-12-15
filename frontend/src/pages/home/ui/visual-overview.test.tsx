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
