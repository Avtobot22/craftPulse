import { it, expect } from 'vitest'
import type { MetricValueProps } from '@/entities/metric'
import { queueComposition } from './queue-composition'
const queue: MetricValueProps['value'] = {
  state: 'ASSESSED',
  value: 16,
  unit: 'count',
  n: 16,
  numerator: null,
  denominator: null,
  missing_count: 0,
  excluded_count: 0,
  low_sample: false,
  reason_code: null,
  bound: null,
}
const share = {
  ...queue,
  unit: 'ratio',
  numerator: 3,
  denominator: 12,
  value: 0.25,
  excluded_count: 4,
}

it('считает назначенных только в пределах известного поля', () => {
  expect(queueComposition(queue, share)).toEqual({
    assigned: 9,
    without: 3,
    unknown: 4,
    total: 16,
  })
})
it('не восстанавливает состав из одной доли, несовпадающей базы или частичных данных', () => {
  expect(queueComposition(queue, { ...share, numerator: null })).toBeUndefined()
  expect(
    queueComposition(queue, { ...share, excluded_count: 0 }),
  ).toBeUndefined()
  expect(queueComposition(queue, { ...share, denominator: 0 })).toBeUndefined()
  expect(
    queueComposition({ ...queue, state: 'BOUNDED' }, share),
  ).toBeUndefined()
  expect(
    queueComposition(queue, { ...share, missing_count: 1 }),
  ).toBeUndefined()
})
