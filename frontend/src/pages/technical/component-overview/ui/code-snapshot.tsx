import { useState } from 'react'
import { formatValue, metricReason } from '@/entities/metric'
import { FactBar, FactTable, HistoryDisclosure, StatusTime } from '@/shared/ui'
import {
  assessedCount,
  codeScope,
  columnName,
  composition,
  factColumn,
  languageName,
  measuredValue,
  snapshotGroups,
  snapshotRows,
  statisticOrder,
} from '../model/code-facts'
import type { Fact, MetricId } from '../model/code-facts'
import './code-snapshot.css'

const reasons: Record<string, string> = {
  report_partial: 'Отчёт получен частично',
  report_completeness_unknown: 'Полнота отчёта неизвестна',
  profile_threshold_missing: 'Порог не задан в профиле',
  file_inventory_missing: 'Нет списка файлов',
  no_analyzed_functions: 'Нет измеренных функций',
  no_analyzed_lines: 'Нет измеренных строк',
  clone_scope_unverified: 'Объём проверенного кода не подтверждён',
  clone_lines_exceed_scope:
    'Число дублированных строк превышает объём проверки',
  parameter_count_unknown: 'Число параметров доступно не для всех функций',
}
function CodeReading({
  fact,
  maximum,
  graphics,
}: {
  fact: Fact
  maximum: number | undefined
  graphics: boolean
}) {
  const { value: v, metric_id: id } = fact
  const reading = measuredValue(fact)
  const { numerator, denominator } = v
  const count = assessedCount(fact)
  const basis =
    reading !== undefined &&
    numerator !== null &&
    denominator !== null &&
    denominator > 0 &&
    (id === 'C05' || id === 'C08')
  const above =
    fact.estimator === 'above_threshold' || fact.estimator === 'over_five'
  const aboveRatio =
    above && count !== undefined && v.n !== null && v.n > 0 && count <= v.n
      ? count / v.n
      : undefined
  const ratio =
    basis && v.state === 'ASSESSED' && v.value !== null
      ? v.unit === 'ratio'
        ? v.value
        : v.unit === 'percent'
          ? v.value / 100
          : undefined
      : aboveRatio
  const reason =
    v.reason_code && Object.hasOwn(reasons, v.reason_code)
      ? reasons[v.reason_code]
      : metricReason(v.reason_code)
  const warning =
    reason ??
    (v.state === 'PROVISIONAL'
      ? 'Предварительное значение'
      : v.state === 'BOUNDED'
        ? 'Известна граница'
        : !reading && v.state !== 'NOT_APPLICABLE'
          ? 'Недостаточно данных'
          : null)
  return (
    <div className="cp-code-reading">
      {aboveRatio !== undefined ? (
        <strong>{formatValue(aboveRatio, 'ratio')}</strong>
      ) : reading ? (
        <strong>{reading}</strong>
      ) : (
        <span className="cp-fact-note">
          {v.state === 'NOT_APPLICABLE' ? 'Неприменимо' : 'Не измерено'}
        </span>
      )}
      {graphics &&
        (ratio !== undefined ? (
          <FactBar
            value={ratio}
            label={'Доля · ' + formatValue(ratio, 'ratio')}
          />
        ) : (
          maximum !== undefined && (
            <FactBar
              value={count}
              maximum={maximum}
              kind="relative"
              label={'Максимум в столбце · ' + formatValue(maximum, '')}
            />
          )
        ))}
      {basis && (
        <span className="cp-fact-note">
          {formatValue(numerator, '')} из {formatValue(denominator, '')}{' '}
          {id === 'C05' ? 'функций' : 'строк'}
        </span>
      )}
      {aboveRatio !== undefined && v.n !== null && (
        <span className="cp-fact-note">
          {reading} из {formatValue(v.n, '')} функций
        </span>
      )}
      {warning && (
        <span className="cp-fact-note" data-alert>
          {warning}
        </span>
      )}
      {v.low_sample && (
        <span className="cp-fact-note" data-alert>
          Малая выборка
        </span>
      )}
      {v.missing_count > 0 && (
        <span className="cp-fact-note" data-alert>
          Пропущено {formatValue(v.missing_count, '')}
        </span>
      )}
    </div>
  )
}

function SnapshotSection({
  facts,
  ids,
  title,
  graphics,
}: {
  facts: Fact[]
  ids: MetricId[]
  title: string
  graphics: boolean
}) {
  const group = facts.filter((f) => ids.some((id) => id === f.metric_id))
  const rows = snapshotRows(group)
  const first = rows[0]?.first
  if (!first) return null
  const sameSource = rows.every(
    (r) =>
      r.first.source === first.source && r.first.producer === first.producer,
  )
  const differentDates = rows.some(
    (r) =>
      r.first.window.from !== first.window.from ||
      r.first.window.to !== first.window.to,
  )
  const columns = [
    ...new Map(group.map((f) => [factColumn(f), f])).values(),
  ].sort(
    (a, b) =>
      ids.indexOf(a.metric_id as MetricId) -
        ids.indexOf(b.metric_id as MetricId) ||
      (statisticOrder.get(a.estimator ?? '') ?? 4) -
        (statisticOrder.get(b.estimator ?? '') ?? 4),
  )
  const volume =
    first.metric_id === 'C01' && rows.some((r) => composition(r.cells))
  const limits = columns.map((column) => {
    if (
      !sameSource ||
      differentDates ||
      column.estimator === 'over_five' ||
      column.estimator === 'above_threshold' ||
      first.metric_id === 'C01'
    )
      return
    const values = rows.flatMap((r) => {
      const cell = r.cells.get(factColumn(column))
      const n = cell?.length === 1 ? assessedCount(cell[0]) : undefined
      return n === undefined ? [] : [n]
    })
    return new Set(values).size > 1 ? Math.max(...values) : undefined
  })
  return (
    <section className="cp-code-snapshot__section" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {sameSource && <span className="cp-fact-note">{codeScope(first)}</span>}
      </header>
      <FactTable
        label={title}
        dimension="Язык"
        compact
        columns={[
          ...columns.map(columnName),
          ...(volume ? ['Всего строк', 'Доля тестового кода'] : []),
        ]}
        rows={rows.map(({ key, first: source, cells }) => {
          const split = volume ? composition(cells) : undefined
          const share =
            split && split.total > 0
              ? formatValue(split.tests / split.total, 'ratio')
              : undefined
          return {
            key,
            label: (
              <>
                {languageName(source.language ?? '')}
                {!sameSource && (
                  <span className="cp-fact-note">{codeScope(source)}</span>
                )}
                {differentDates && (
                  <span className="cp-fact-note">
                    с <StatusTime value={source.window.from} /> до{' '}
                    <StatusTime value={source.window.to} />
                  </span>
                )}
              </>
            ),
            cells: [
              ...columns.map((column, i) =>
                cells
                  .get(factColumn(column))
                  ?.map((fact, j) => (
                    <CodeReading
                      key={j}
                      fact={fact}
                      maximum={limits[i]}
                      graphics={graphics}
                    />
                  )),
              ),
              ...(volume
                ? [
                    split && <strong>{formatValue(split.total, '')}</strong>,
                    share && split ? (
                      <>
                        <strong>{share}</strong>
                        {graphics && (
                          <FactBar
                            value={split.tests}
                            maximum={split.total}
                            kind="split"
                            label={'Тестовый код · ' + share}
                          />
                        )}
                      </>
                    ) : undefined,
                  ]
                : []),
            ],
          }
        })}
      />
      <HistoryDisclosure
        disclosureId={'code-snapshot-' + ids.join('-')}
        className="cp-code-snapshot__details"
      >
        <summary>Источник и период</summary>
        <ul>
          {rows.map(({ key, first: f, cells }) => (
            <li key={key}>
              {languageName(f.language ?? '')} · {codeScope(f)} · с{' '}
              <StatusTime value={f.window.from} /> до{' '}
              <StatusTime value={f.window.to} />
              <div>
                {[...cells.values()].flat().map((cell, i) => (
                  <span key={i}>
                    {cell.metric_id} · {columnName(cell)}
                    {cell.value.n !== null &&
                      ' · выборка ' + String(cell.value.n)}
                    {cell.value.excluded_count > 0 &&
                      ' · исключено ' + String(cell.value.excluded_count)}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </HistoryDisclosure>
    </section>
  )
}

export function CodeSnapshot({ facts }: { facts: Fact[] }) {
  const [selected, setSelected] = useState<string>()
  const [graphics, setGraphics] = useState(true)
  const languages = [...new Set(facts.map((f) => f.language ?? ''))]
  const language =
    selected !== undefined && languages.includes(selected)
      ? selected
      : undefined
  const visible =
    language === undefined
      ? facts
      : facts.filter((f) => (f.language ?? '') === language)
  return (
    <div className="cp-code-snapshot">
      <div className="cp-code-snapshot__filters">
        {languages.length > 1 && (
          <div role="group" aria-label="Языки кода">
            {[undefined, ...languages].map((item) => (
              <button
                type="button"
                key={item ?? 'all-languages'}
                aria-pressed={language === item}
                onClick={() => {
                  setSelected(item)
                }}
              >
                {item === undefined ? 'Все языки' : languageName(item)}
              </button>
            ))}
          </div>
        )}
        <div role="group" aria-label="Отображение измерений">
          <button
            type="button"
            aria-pressed={graphics}
            onClick={() => {
              setGraphics(true)
            }}
          >
            С графикой
          </button>
          <button
            type="button"
            aria-pressed={!graphics}
            onClick={() => {
              setGraphics(false)
            }}
          >
            Только числа
          </button>
        </div>
      </div>
      {graphics && (
        <div className="cp-code-snapshot__legend">
          <span>Доля по шкале от 0 до 100 %</span>
          {language === undefined && languages.length > 1 && (
            <span>Значение относительно максимума в столбце</span>
          )}
        </div>
      )}
      {snapshotGroups.map((group) => (
        <SnapshotSection
          key={group.title}
          facts={visible}
          graphics={graphics}
          {...group}
        />
      ))}
    </div>
  )
}
