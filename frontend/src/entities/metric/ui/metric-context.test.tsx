import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { components } from '@/shared/api'
import { MetricContext } from './metric-context'

it('explains published T23 counts even when source-specific actions are hidden', () => {
  const value = {
    state: 'ASSESSED',
    value: 1 / 11,
    unit: 'ratio',
    n: 11,
    numerator: 1,
    denominator: 11,
    missing_count: 0,
    excluded_count: 0,
    bound: null,
    reason_code: null,
    low_sample: true,
  } satisfies components['schemas']['MetricValue']
  render(<MetricContext metric="T23" value={value} showActions={false} />)
  expect(
    screen.getByText(
      'Переоткрыты 1 из 11 завершённых задач, по которым истёк срок наблюдения.',
    ),
  ).toBeVisible()
})
