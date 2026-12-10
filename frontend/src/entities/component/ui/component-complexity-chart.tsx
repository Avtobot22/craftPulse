import { Button } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import { generatePath } from 'react-router'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, routePaths } from '@/shared/config'
import { InspectionLink, EmptyState } from '@/shared/ui'
import './component-complexity-chart.css'

export type ComponentComplexityRow = OpenCodes<
  components['schemas']['ComponentComplexity']
>

type Measured = ComponentComplexityRow & {
  ccn_threshold: number
  measured_functions: number
  functions_above_threshold: number
}

const languageNames = {
  go: 'Go',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
}

const missingStates = {
  profile_missing: 'Штатный Lizard не настроен для компонента.',
  branch_missing: 'Основная ветка репозитория не определена.',
  report_missing: 'Нет отчёта Lizard с основной ветки.',
  report_incomplete: 'Для основной ветки доступны только неполные отчёты.',
  threshold_missing: 'В отчёте отсутствует порог CCN.',
  no_analyzed_functions: 'В отчёте нет измеренных функций.',
}

const formatNumber = new Intl.NumberFormat('ru-RU')
const formatFraction = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})

function isMeasured(row: ComponentComplexityRow): row is Measured {
  return (
    row.state === 'measured' &&
    typeof row.ccn_threshold === 'number' &&
    typeof row.measured_functions === 'number' &&
    row.measured_functions > 0 &&
    typeof row.functions_above_threshold === 'number' &&
    row.functions_above_threshold >= 0 &&
    row.functions_above_threshold <= row.measured_functions
  )
}

function chartGroups(rows: readonly ComponentComplexityRow[]) {
  const groups = new Map<number, Measured[]>()
  const missing: ComponentComplexityRow[] = []
  for (const row of rows) {
    if (!isMeasured(row)) {
      missing.push(row)
      continue
    }
    const group = groups.get(row.ccn_threshold)
    if (group) group.push(row)
    else groups.set(row.ccn_threshold, [row])
  }
  return {
    groups: [...groups.entries()].sort(([a], [b]) => a - b),
    missing,
  }
}

export function ComponentComplexityChart({
  rows,
  context,
}: {
  rows: readonly ComponentComplexityRow[]
  context: URLSearchParams
}) {
  const heading = useId()
  const [language, setLanguage] = useState('')
  const languages = [
    ...new Set(rows.map((row) => row.language).filter(Boolean)),
  ]
  const selected = languages.includes(language) ? language : ''
  const { groups, missing } = chartGroups(
    rows.filter((row) => !selected || row.language === selected),
  )

  return (
    <figure className="cp-complexity-chart" aria-labelledby={heading}>
      <figcaption className="cp-complexity-chart__caption">
        <h2 id={heading}>Сложность функций по компонентам</h2>
        <p>
          Последний полный отчёт Lizard с основной ветки для компонента и языка.
        </p>
      </figcaption>
      {languages.length > 1 && (
        <div
          className="cp-complexity-chart__filters"
          role="group"
          aria-label="Язык анализа"
        >
          {['', ...languages].map((item) => (
            <Button
              key={item}
              size="m"
              view={selected === item ? 'outlined' : 'flat'}
              selected={selected === item}
              onClick={() => {
                setLanguage(item)
              }}
            >
              {item ? contractLabel(languageNames, item) : 'Все языки'}
            </Button>
          ))}
        </div>
      )}
      {groups.length > 0 && (
        <ul className="cp-complexity-chart__legend" aria-label="Обозначения">
          <li>
            <i aria-hidden="true" />В пределах порога
          </li>
          <li>
            <i aria-hidden="true" />
            Выше порога
          </li>
        </ul>
      )}
      {groups.map(([threshold, group]) => (
        <MeasuredGroup
          key={threshold}
          threshold={threshold}
          rows={group}
          context={context}
        />
      ))}
      {missing.length > 0 && (
        <div className="cp-complexity-chart__missing">
          <h3>Без подтверждённого измерения</h3>
          <ul>
            {missing.map((row) => (
              <li key={rowKey(row)}>
                <ComponentLink row={row} context={context} />
                <p>
                  {Object.hasOwn(missingStates, row.state)
                    ? contractLabel(missingStates, row.state)
                    : 'Результат измерения недоступен.'}
                  {row.measured_functions !== undefined && (
                    <>
                      {' '}
                      Измерено функций —{' '}
                      {formatNumber.format(row.measured_functions)}.
                    </>
                  )}
                </p>
                <RunLink row={row} context={context} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === 0 && (
        <EmptyState title="Нет доступных компонентов для сравнения." />
      )}
    </figure>
  )
}

function MeasuredGroup({
  threshold,
  rows,
  context,
}: {
  threshold: number
  rows: readonly Measured[]
  context: URLSearchParams
}) {
  const ordered = [...rows].sort(
    (a, b) =>
      b.functions_above_threshold - a.functions_above_threshold ||
      b.measured_functions - a.measured_functions ||
      a.component_path.localeCompare(b.component_path),
  )
  const maximum = rows.reduce(
    (value, row) => Math.max(value, row.measured_functions),
    1,
  )
  return (
    <div className="cp-complexity-chart__group">
      <h3>
        Порог <abbr title="Цикломатическая сложность">CCN</abbr>{' '}
        {formatNumber.format(threshold)}
      </h3>
      <div className="cp-complexity-chart__axis" aria-hidden="true">
        <div>
          <span>0</span>
          <span>{formatNumber.format(maximum)}</span>
        </div>
      </div>
      <ul className="cp-complexity-chart__measurements">
        {ordered.map((row) => {
          const above = row.functions_above_threshold
          const measured = row.measured_functions
          return (
            <li className="cp-complexity-chart__measured" key={rowKey(row)}>
              <ComponentLink row={row} context={context} />
              <div className="cp-complexity-chart__bar" aria-hidden="true">
                <span
                  style={{
                    width: `${String(((measured - above) / maximum) * 100)}%`,
                  }}
                />
                <span
                  style={{ width: `${String((above / maximum) * 100)}%` }}
                />
              </div>
              <div className="cp-complexity-chart__result">
                <p>
                  <strong>
                    {formatNumber.format(above)} из{' '}
                    {formatNumber.format(measured)}
                  </strong>{' '}
                  выше порога · {formatFraction.format(above / measured)}
                </p>
                <RunLink row={row} context={context} />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function rowKey(row: ComponentComplexityRow) {
  return `${row.component_id}/${row.language}`
}

function ComponentLink({
  row,
  context,
}: {
  row: ComponentComplexityRow
  context: URLSearchParams
}) {
  const name = row.component_path || (row.repository_name ?? 'Весь репозиторий')
  const metadata = [
    row.component_path && row.repository_name,
    row.language && contractLabel(languageNames, row.language),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="cp-complexity-chart__component">
      <InspectionLink
        id={`component-complexity-${rowKey(row)}`}
        to={{
          pathname: generatePath(routePaths.componentOverview, {
            componentId: row.component_id,
          }),
          search: context.toString(),
        }}
      >
        {name}
      </InspectionLink>
      {metadata && <small>{metadata}</small>}
    </div>
  )
}

function RunLink({
  row,
  context,
}: {
  row: ComponentComplexityRow
  context: URLSearchParams
}) {
  return (
    row.run_id && (
      <InspectionLink
        id={`component-complexity-run-${rowKey(row)}`}
        to={{
          pathname: generatePath(routePaths.pipeline, {
            pipelineId: row.run_id,
          }),
          search: context.toString(),
        }}
      >
        Прогон {row.branch ?? 'основной ветки'}
      </InspectionLink>
    )
  )
}
