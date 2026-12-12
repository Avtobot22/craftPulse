import { expect, it } from 'vitest'
import { flowCount } from './task-flow'

it('keeps the confirmed count and uncertainty separate', () => {
  const count = {
    state: 'BOUNDED',
    value: null,
    numerator: 105,
    bound: { kind: 'upper', value: 110 },
  } as const
  expect(flowCount(count)).toEqual({
    label: '105–110',
    amount: 105,
    maximum: 110,
    bounded: true,
  })
  expect(flowCount({ ...count, numerator: null })?.label).toBe('≤ 110')
  expect(flowCount({ ...count, state: 'UNKNOWN' })).toBeUndefined()
  expect(flowCount({ ...count, state: 'ASSESSED', value: 0 })?.label).toBe('0')
})
