import { describe, expect, it } from 'vitest'
import type { Value } from './reading'
import { barScale, comparisonScale, metricTrend } from './visualization'

function value(n: number, props: Partial<Value> = {}): Value {
  return {
    value: n,
    state: 'ASSESSED',
    unit: 'count',
    n,
    low_sample: false,
    missing_count: 0,
    excluded_count: 0,
    reason_code: null,
    numerator: null,
    denominator: null,
    bound: null,
    ...props,
  }
}
function point(day: number, n: number, props: Partial<Value> = {}) {
  return {
    point_start: new Date(Date.UTC(2026, 0, day)).toISOString(),
    value: value(n, props),
  }
}
const history = {
  step: 'week',
  timeZone: 'UTC',
  selected: point(15, 0).point_start,
}
describe('Динамика одной серии', () => {
  it('сортирует точки, сохраняет ноль и сравнивает выбранный шаг, а не последний', () => {
    const result = metricTrend(
      { ...history, points: [point(22, 9), point(15, 0), point(8, 3)] },
      'count',
    )
    expect(result?.delta).toBe('−3 шт.')
    expect(result?.current).toBe(1)
    expect(result?.samples.map((p) => p.n)).toEqual([3, 0, 9])
  })
  it.each([
    'UNKNOWN',
    'BOUNDED',
    'PROVISIONAL',
    'NOT_EVALUATED',
    'NOT_APPLICABLE',
  ])('не соединяет точки через %s', (state) => {
    const result = metricTrend(
      {
        ...history,
        points: [
          point(1, 1),
          point(8, 3, { state, bound: { kind: 'lower', value: 1 } }),
          point(15, 5),
        ],
      },
      'count',
    )
    expect(result?.delta).toBeUndefined()
    expect(result?.samples[1]?.n).toBeNull()
    expect(result?.hasGaps).toBe(true)
  })
  it('не строит временной ряд из одной оценки, разных единиц и пропуска', () => {
    expect(
      metricTrend(
        {
          ...history,
          points: [
            point(1, 1),
            point(8, 3, { unit: 'seconds' }),
            point(15, 0, { value: null }),
          ],
        },
        'count',
      ),
    ).toBeUndefined()
  })
  it('оставляет место для пропущенного шага без вычисления изменения', () => {
    const result = metricTrend(
      { ...history, points: [point(1, 1), point(15, 2), point(22, 8)] },
      'count',
    )
    expect(result?.samples[1]?.x).toBeCloseTo(2 / 3)
    expect(result?.delta).toBeUndefined()
    expect(result?.hasGaps).toBe(true)
  })
  it('использует календарный месяц и процентные пункты', () => {
    const ratio = { unit: 'ratio', denominator: 20 }
    const result = metricTrend(
      {
        ...history,
        step: 'month',
        selected: point(32, 0).point_start,
        points: [point(1, 0.2, ratio), point(32, 0.35, ratio)],
      },
      'ratio',
    )
    expect(result?.delta).toBe('+15 п. п.')
  })
  it('учитывает переход на летнее время', () => {
    const selected = '2026-03-30T00:00:00+02:00'
    const points = [
      {
        point_start: '2026-03-29T00:00:00+01:00',
        value: value(120, { unit: 'seconds' }),
      },
      { point_start: selected, value: value(180, { unit: 'seconds' }) },
    ]
    expect(
      metricTrend(
        { step: 'day', timeZone: 'Europe/Berlin', points, selected },
        'seconds',
      )?.delta,
    ).toBe('+1 мин')
  })
})
describe('Шкала среза', () => {
  it('отличает доли от процентов, отклоняет нулевую базу и выход за шкалу', () => {
    expect(
      barScale(value(0.25, { unit: 'ratio', denominator: 4 }))?.fraction,
    ).toBe(0.25)
    expect(
      barScale(value(25, { unit: 'percent', denominator: 4 }))?.fraction,
    ).toBe(0.25)
    expect(
      barScale(value(0.25, { unit: 'ratio', denominator: 0 })),
    ).toBeUndefined()
    expect(
      barScale(value(2, { unit: 'ratio', denominator: 1 })),
    ).toBeUndefined()
  })
  it('требует две сопоставимые оценки для относительной шкалы', () => {
    expect(
      comparisonScale([value(1), value(2, { state: 'BOUNDED' })]),
    ).toBeUndefined()
    expect(
      comparisonScale([value(1), value(2, { unit: 'seconds' })]),
    ).toBeUndefined()
    expect(
      barScale(value(2), comparisonScale([value(2), value(8)]))?.fraction,
    ).toBe(0.25)
  })
})
