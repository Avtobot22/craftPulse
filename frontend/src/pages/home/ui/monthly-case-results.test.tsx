import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import type { components } from '@/shared/api'
import { MonthlyCaseResults } from './monthly-case-results'

it('separates executions, builds and distinct cases with measured files', () => {
  const report: components['schemas']['TestHistory'] = {
    access_limited: false,
    attention: [],
    months: [],
    coverage: [],
    cases_seen: 2,
    mapped_cases: 1,
    junit_runs: 2,
    new_cases: 0,
    failing_cases: 1,
    case_profiles: [
      {
        name: 'refund',
        repository: 'payments',
        config: 'linux',
        jobs: ['unit'],
        case_id: 'case',
        latest_run: 'run',
        runs: 2,
        executions: 3,
        failures: 1,
        timed: 2,
        p50_ms: 0,
        p95_ms: 1200,
        max_ms: 1200,
      },
    ],
  }
  render(
    <MemoryRouter>
      <MonthlyCaseResults report={report} />
    </MemoryRouter>,
  )
  expect(screen.getByText(/1 из 2 тест-кейсов/u)).toBeInTheDocument()
  expect(screen.getByText(/1 из 3/u)).toHaveTextContent('Сборок: 2')
  expect(screen.getByText(/Медиана 0 с/u)).toHaveTextContent('p95 1,2 с')
  expect(screen.getByText(/Показать этот тест/u)).toHaveAttribute(
    'href',
    '/pipelines/run?case_id=case#test-executions',
  )
})
