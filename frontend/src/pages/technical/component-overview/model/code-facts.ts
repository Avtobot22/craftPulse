import { formatValue } from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel } from '@/shared/config'

export type Fact = OpenCodes<
  components['schemas']['ComponentOverview']['facts'][number]
>

export const metricLabels = {
  C01: 'Объём проанализированного кода',
  C04: 'Цикломатическая сложность функций',
  C05: 'Доля функций выше порога сложности',
  C06: 'Длина функций',
  C07: 'Число параметров функции',
  C08: 'Доля дублированных строк',
  C09: 'Группы дубликатов',
}

export type MetricId = keyof typeof metricLabels

export const statisticOrder = new Map([
  ['production', 0],
  ['test', 1],
  ['p50', 0],
  ['p90', 1],
  ['max', 2],
  ['above_threshold', 3],
  ['over_five', 3],
])

const estimators = {
  production: 'Основной код',
  test: 'Тестовый код',
  p50: 'Медиана',
  p90: '90-й процентиль',
  over_five: 'Функций с более чем пятью параметрами',
  max: 'Максимум',
  above_threshold: 'Длиннее порога',
}

const sources = {
  builtin: 'Штатная проверка',
  import: 'Импортированный отчёт',
}

export const emptyReasons: Record<string, string> = {
  code_profile_missing:
    'Для этого компонента анализ кода не настроен. Чтобы увидеть структуру кода, дубликаты и историю Git, выберите компонент с профилем анализа кода.',
  code_report_missing:
    'Профиль подтверждён. Чтобы увидеть структуру кода, нужен полный отчёт анализа этого компонента.',
}

export function measuredValue({ value, metric_id, estimator }: Fact) {
  if (
    (value.unit === 'ratio' || value.unit === 'percent') &&
    (value.denominator === null || value.denominator <= 0)
  )
    return undefined

  const isLineCount =
    metric_id === 'C01' ||
    (metric_id === 'C06' && estimator !== 'above_threshold')
  const unit = value.unit === 'count' ? (isLineCount ? 'стр.' : '') : value.unit
  if (
    (value.state === 'ASSESSED' || value.state === 'PROVISIONAL') &&
    value.value !== null
  )
    return formatValue(value.value, unit)
  if (
    value.state === 'BOUNDED' &&
    (value.bound?.kind === 'lower' || value.bound?.kind === 'upper')
  ) {
    const { kind, value: bound } = value.bound
    return (
      (kind === 'lower' ? 'Не менее ' : 'Не более ') +
      formatValue(bound, unit, kind)
    )
  }
  return undefined
}

export function statistic(fact: Fact, variants: number) {
  if (fact.estimator) return contractLabel(estimators, fact.estimator)
  return variants > 1 ? 'Вариант измерения не указан' : 'Значение'
}

export function sourceName(fact: Fact) {
  return [contractLabel(sources, fact.source), fact.producer, fact.language]
    .filter(Boolean)
    .join(', ')
}

export function sameSnapshot(first: Fact, second: Fact) {
  return (
    first.source === second.source &&
    first.producer === second.producer &&
    first.language === second.language &&
    first.window.from === second.window.from &&
    first.window.to === second.window.to
  )
}

export function volumeShare(facts: Fact[]) {
  const [production, test] = facts
  if (
    facts.length !== 2 ||
    !production ||
    !test ||
    production.estimator !== 'production' ||
    test.estimator !== 'test' ||
    !sameSnapshot(production, test)
  )
    return undefined

  const [mainLines, testLines] = [production.value, test.value]
  if (
    mainLines.state !== 'ASSESSED' ||
    testLines.state !== 'ASSESSED' ||
    mainLines.unit !== 'count' ||
    testLines.unit !== 'count' ||
    mainLines.value === null ||
    testLines.value === null ||
    mainLines.value < 0 ||
    testLines.value < 0 ||
    mainLines.value + testLines.value === 0
  )
    return undefined

  return mainLines.value / (mainLines.value + testLines.value)
}

const languages: Record<string, string> = {
  go: 'Go',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  js: 'JavaScript',
  java: 'Java',
  rust: 'Rust',
}
export function languageName(language: string) {
  return language
    ? Object.hasOwn(languages, language)
      ? languages[language]
      : language
    : 'Язык не указан'
}

export function codeScope(fact: Fact) {
  return [contractLabel(sources, fact.source), fact.producer]
    .filter(Boolean)
    .join(' · ')
}

export const snapshotGroups = [
  { title: metricLabels.C01, ids: ['C01'] },
  { title: 'Дублирование', ids: ['C08', 'C09'] },
  { title: metricLabels.C04, ids: ['C04', 'C05'] },
  { title: metricLabels.C06, ids: ['C06'] },
  { title: metricLabels.C07, ids: ['C07'] },
] satisfies { title: string; ids: MetricId[] }[]

export function factColumn(fact: Fact) {
  return JSON.stringify([fact.metric_id, fact.estimator])
}

export function columnName(fact: Fact) {
  if (fact.metric_id === 'C07' && fact.estimator === 'over_five')
    return 'Больше 5 параметров'
  if (fact.estimator === 'above_threshold') return 'Функции длиннее порога'
  if (fact.estimator) return statistic(fact, 1)
  return metricLabels[fact.metric_id as MetricId]
}

export function assessedCount(fact?: Fact) {
  const v = fact?.value
  return v?.unit === 'count' &&
    v.state === 'ASSESSED' &&
    v.value !== null &&
    v.value >= 0 &&
    Number.isFinite(v.value)
    ? v.value
    : undefined
}

// The API carries the latest observation per profile, but not a profile ID.
// Conflicting observations must remain visible and cannot form a new total.
export function snapshotRows(facts: Fact[]) {
  const rows = new Map<
    string,
    { key: string; first: Fact; cells: Map<string, Fact[]> }
  >()
  for (const fact of facts) {
    const key = JSON.stringify([
      fact.source,
      fact.producer,
      fact.window.from,
      fact.window.to,
      fact.language,
    ])
    const row = rows.get(key) ?? {
      key,
      first: fact,
      cells: new Map<string, Fact[]>(),
    }
    const column = factColumn(fact)
    const cell = row.cells.get(column) ?? []
    cell.push(fact)
    row.cells.set(column, cell)
    rows.set(key, row)
  }
  return [...rows.values()]
}

export function composition(cells: Map<string, Fact[]>) {
  const values = [...cells.values()].flat()
  const main = values.find((f) => f.estimator === 'production')
  const test = values.find((f) => f.estimator === 'test')
  if (values.length !== 2 || !main || !test) return
  const mainCount = assessedCount(main)
  const testCount = assessedCount(test)
  if (mainCount === undefined || testCount === undefined) return
  return { total: mainCount + testCount, tests: testCount }
}
