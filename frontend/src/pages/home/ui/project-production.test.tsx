import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import type { components } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { ProjectProduction } from './project-production'

afterEach(cleanup)

it('opens an error spike and inspects a candidate deployment and its changes', async () => {
  const service = {
    id: '0193a5b0-5555-7000-8000-000000000001',
    name: 'Refunds',
  }
  const period = { from: '2026-11-30T00:00:00Z', to: '2026-12-04T00:00:00Z' }
  const sample: components['schemas']['ProjectProductionReport'] = {
    access_limited: false,
    cohorts: [],
    incidents: [
      {
        observation: {
          source: 'observability',
          external_id: 'spike-17',
          source_url: 'https://observability.example/spike-17',
          environment: 'primary',
          exposure: 'production',
          occurred_at: '2026-12-02T03:00:00Z',
          observed_at: '2026-12-02T03:00:00Z',
          incident: {
            title: 'Всплеск тайм-аутов',
            signal: 'error_spike',
            service_ids: [service.id],
          },
        },
        services: [service],
        candidate_count: 1,
        candidates: [
          {
            service,
            observation: {
              source: 'release-gateway',
              external_id: 'rollout-18',
              source_url: 'https://releases.example/rollout-18',
              environment: 'primary',
              exposure: 'production',
              occurred_at: '2026-12-02T02:00:00Z',
              observed_at: '2026-12-02T02:00:00Z',
              deployment: {
                service_id: service.id,
                status: 'succeeded',
                incident_map_complete: false,
                changes_complete: true,
                changes: [
                  {
                    area_id: service.id,
                    sha: 'b'.repeat(40),
                    url: 'https://code.example/changes/18',
                  },
                ],
              },
            },
          },
        ],
      },
    ],
  }
  const fetcher = vi.fn<typeof fetch>(() =>
    Promise.resolve(jsonResponse(sample)),
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ProjectProduction
        api={new ApiClient(fetcher)}
        project={service.id}
        period={period}
      />
    </QueryClientProvider>,
  )
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Деплои и воздействие на production'))
  expect(
    await screen.findByRole('link', { name: 'Всплеск тайм-аутов' }),
  ).toHaveAttribute('href', 'https://observability.example/spike-17')
  expect(screen.getByText(/UTC · primary · Refunds/u)).toBeVisible()
  expect(screen.queryByText(/Источник подтвердил связь/u)).toBeNull()
  fireEvent.click(screen.getByText('Деплои перед сигналом · 1'))
  expect(
    screen.getByRole('link', { name: 'release-gateway/rollout-18' }),
  ).toHaveAttribute('href', 'https://releases.example/rollout-18')
  fireEvent.click(screen.getByText('Изменения · 1'))
  expect(screen.getByRole('link', { name: 'b'.repeat(12) })).toHaveAttribute(
    'href',
    'https://code.example/changes/18',
  )
})
