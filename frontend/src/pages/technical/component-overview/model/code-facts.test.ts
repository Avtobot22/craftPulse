import { expect, it } from 'vitest'
import { composition, snapshotRows } from './code-facts'
import type { Fact } from './code-facts'
const main: Fact = {
  metric_id: 'C01',
  source: 'builtin',
  language: 'go',
  producer: 'lizard',
  estimator: 'production',
  window: { from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z' },
  value: {
    state: 'ASSESSED',
    value: 110618,
    unit: 'count',
    n: null,
    numerator: null,
    denominator: null,
    missing_count: 0,
    excluded_count: 0,
    reason_code: null,
    bound: null,
    low_sample: false,
  },
}
const tests = {
  ...main,
  estimator: 'test',
  value: { ...main.value, value: 55436 },
}

it('сопоставляет основной и тестовый код без зависимости от порядка', () => {
  const rows = snapshotRows([tests, main])
  expect(rows.map((r) => composition(r.cells))).toEqual([
    { total: 166054, tests: 55436 },
  ])
})
it('разводит языки, источники, анализаторы и периоды и не суммирует их', () => {
  for (const patch of [
    { language: 'python' },
    { source: 'import' },
    { producer: 'third party' },
    { window: { ...main.window, from: '2026-09-01T00:00:00Z' } },
  ]) {
    const rows = snapshotRows([main, { ...tests, ...patch }])
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => !composition(r.cells))).toBe(true)
  }
})
it('сохраняет повторные измерения, отличает ноль от пропуска и от границы', () => {
  const rows = snapshotRows([main, tests, tests])
  expect(rows.flatMap((r) => [...r.cells.values()].flat())).toHaveLength(3)
  expect(rows.map((r) => composition(r.cells))).toEqual([undefined])
  for (const patch of [
    { value: null },
    { value: -1 },
    { state: 'BOUNDED' },
    { state: 'PROVISIONAL' },
    { unit: 'seconds' },
  ]) {
    expect(
      snapshotRows([
        main,
        { ...tests, value: { ...tests.value, ...patch } },
      ]).map((r) => composition(r.cells)),
    ).toEqual([undefined])
  }
  expect(
    snapshotRows([main, { ...tests, value: { ...tests.value, value: 0 } }]).map(
      (r) => composition(r.cells),
    ),
  ).toEqual([{ total: 110618, tests: 0 }])
})
