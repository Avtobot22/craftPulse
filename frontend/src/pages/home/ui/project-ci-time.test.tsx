import { ThemeProvider } from '@gravity-ui/uikit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import type { ProjectCITime as CITime } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { chooseOption } from '../../../../test/choose-option'
import { activityPeriod, operationsLink } from '../model/operations'
import { ProjectCITime } from './project-ci-time'

const project = '0193a5b0-5555-7000-8000-000000000001'
const pipeline = '0193a5b0-5555-7000-8000-000000000002'
const fingerprint = 'b'.repeat(64)

function ExampleDestination() {
  return <h1>{useParams().jobKey}</h1>
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('separates measured time and retries and opens the example job and pipeline', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T13:00:00Z'))
  const sample: CITime = {
    attempts: 8,
    measured_attempts: 6,
    job_count: 2,
    access_limited: true,
    access_notes: [],
    incomplete_history: true,
    data: [
      {
        area_id: project,
        source_name: 'qa/payments',
        job_key: 'scan: go/x',
        attempts: 6,
        measured_attempts: 6,
        total_seconds: 185,
        retries: 2,
        measured_retries: 1,
        retry_seconds: 30,
        example_pipeline_id: pipeline,
        example_config_fingerprint: fingerprint,
      },
      {
        area_id: project,
        source_name: 'qa/payments',
        job_key: 'report',
        attempts: 2,
        measured_attempts: 0,
        total_seconds: null,
        retries: 0,
        measured_retries: 0,
        retry_seconds: 0,
        example_pipeline_id: pipeline,
        example_config_fingerprint: fingerprint,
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
    <ThemeProvider theme="light">
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <Routes>
            <Route
              path="/"
              element={
                <ProjectCITime
                  api={new ApiClient(fetcher)}
                  project={project}
                  link={operationsLink(project)}
                />
              }
            />
            <Route
              path="/pipelines/:pipelineId/jobs/:jobKey"
              element={<ExampleDestination />}
            />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
  const table = await screen.findByRole('table', {
    name: 'Время выполнения по заданиям и источникам',
  })
  expect(
    screen.getByText('Некоторые источники передали часть истории попыток.'),
  ).toBeVisible()
  expect(
    screen.getByText('Показаны данные CI из источников, доступных вам.'),
  ).toBeVisible()
  expect(screen.getByText(/длительность известна для/iu)).toHaveTextContent(
    '6 из 8 попыток',
  )
  const row = within(table).getByRole('row', { name: /scan: go\/x/u })
  expect(within(row).getByText('3 мин 5 с')).toBeVisible()
  expect(within(row).getByText('1 из 2 с временем')).toBeVisible()
  expect(within(row).getByText('30 с')).toBeVisible()
  expect(within(table).getByRole('row', { name: /report/u })).toHaveTextContent(
    'Нет данных',
  )
  const job = new URL(
    within(row)
      .getByRole('link', { name: 'Открыть задание scan: go/x' })
      .getAttribute('href') ?? '',
    'https://craftpulse.test',
  )
  expect(job.pathname.startsWith(`/pipelines/${pipeline}/jobs/`)).toBe(true)
  expect(decodeURIComponent(job.pathname.split('/').at(-1) ?? '')).toBe(
    'scan: go/x',
  )
  expect(Object.fromEntries(job.searchParams)).toEqual({
    project_id: project,
    config_fingerprint: fingerprint,
  })
  expect(
    within(row).getByRole('link', {
      name: 'Открыть сборку задания scan: go/x',
    }),
  ).toHaveAttribute('href', `/pipelines/${pipeline}?project_id=${project}`)
  expect(fetcher).toHaveBeenCalledTimes(1)

  await chooseOption(
    screen.getByRole('combobox', { name: 'Период выполнения заданий CI' }),
    '4 недели',
  )
  await waitFor(() => {
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  const request = fetcher.mock.calls[1]?.[0]
  if (!request) throw new Error('Missing selected period request')
  const second = new URL(
    request instanceof Request ? request.url : request,
    'https://craftpulse.test',
  )
  expect(second.pathname).toBe(`/api/v1/projects/${project}/ci-time`)
  expect(Object.fromEntries(second.searchParams)).toEqual(
    activityPeriod(4, '2026-12-02'),
  )
  fireEvent.click(
    await screen.findByRole('link', { name: 'Открыть задание scan: go/x' }),
  )
  expect(
    await screen.findByRole('heading', { name: 'scan: go/x' }),
  ).toBeVisible()
})
