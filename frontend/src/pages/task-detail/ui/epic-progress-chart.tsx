import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { epicPeriodLabel } from '../model/task-epic'
import type { EpicEventKind, EpicPeriod } from '../model/task-epic'
import './epic-progress-chart.css'

type Measure = 'readiness' | EpicEventKind

const day = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'UTC',
})

const measures = {
  readiness: 'Состав и готовность',
  created: 'Создано в эпике',
  added: 'Добавлено в эпик',
  removed: 'Исключено из эпика',
  closed: 'Впервые завершено',
  reopened: 'Переоткрыто',
} as const

export function EpicProgressChart({
  periods,
  onSelect,
}: {
  periods: EpicPeriod[]
  onSelect: (period: EpicPeriod, measure: Measure) => void
}) {
  const [measure, setMeasure] = useState<Measure>('readiness')
  const rows = [...periods].sort(
    (a, b) => Date.parse(a.from) - Date.parse(b.from),
  )
  const maximum = rows.reduce(
    (max, row) =>
      Math.max(max, (measure === 'readiness' ? row.scope : row[measure]) ?? 0),
    1,
  )
  const labelEvery = Math.max(1, Math.ceil(rows.length / 6))
  return (
    <figure className="cp-epic-chart">
      <figcaption>Как менялись объём и результат</figcaption>
      <div
        className="cp-epic-chart__switch"
        role="group"
        aria-label="Показатель графика"
      >
        {(Object.keys(measures) as Measure[]).map((value) => (
          <Button
            view="flat"
            size="m"
            type="button"
            key={value}
            selected={value === measure}
            onClick={() => {
              setMeasure(value)
            }}
          >
            {measures[value]}
          </Button>
        ))}
      </div>
      <p className="cp-epic-chart__key">
        {measure === 'readiness' ? (
          <>
            <span className="cp-epic-chart__scope">В составе</span>
            <span className="cp-epic-chart__done">Из них завершены</span>
          </>
        ) : (
          measures[measure]
        )}
        <span>Задачи, шкала 0–{maximum}</span>
      </p>
      <div className="cp-epic-chart__viewport">
        <div className="cp-epic-chart__plot">
          {rows.map((row, i) => {
            const count = measure === 'readiness' ? row.scope : row[measure]
            const unknown =
              count === null ||
              (measure !== 'readiness' && row.partial && count === 0)
            const label = epicPeriodLabel(row.from, row.to)
            const detail = unknown
              ? 'данных недостаточно'
              : measure === 'readiness'
                ? `в составе ${String(count)}, завершено ${row.done === null ? 'неизвестно' : String(row.done)}`
                : `${measures[measure]}, ${row.partial ? 'не менее ' : ''}${String(count)}`
            const available =
              measure === 'readiness'
                ? (row.snapshot_members?.length ?? 0) > 0
                : row.events.some((item) => item.kind === measure)
            return (
              <div className="cp-epic-chart__column" key={row.from}>
                <Button
                  view="flat"
                  size="m"
                  className="cp-epic-chart__bar"
                  type="button"
                  aria-label={`${label}, ${detail}`}
                  title={`${label}, ${detail}`}
                  aria-disabled={!available}
                  onClick={() => {
                    if (available) onSelect(row, measure)
                  }}
                >
                  {unknown ? (
                    <span className="cp-epic-chart__gap">—</span>
                  ) : (
                    <>
                      <span
                        className={
                          measure === 'readiness'
                            ? 'cp-epic-chart__base'
                            : 'cp-epic-chart__value'
                        }
                        style={{
                          height: `${String((count / maximum) * 100)}%`,
                        }}
                      />
                      {measure === 'readiness' && row.done !== null && (
                        <span
                          className="cp-epic-chart__value"
                          style={{
                            height: `${String((row.done / maximum) * 100)}%`,
                          }}
                        />
                      )}
                    </>
                  )}
                </Button>
                <span className="cp-epic-chart__tick">
                  {(i % labelEvery === 0 || i === rows.length - 1) &&
                    day.format(new Date(row.from))}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </figure>
  )
}
