import { SectionTitle } from '@/shared/ui'
import { useResizeObserver } from '@gravity-ui/uikit'
import { useCallback, useEffect, useRef } from 'react'
import { queueComposition } from '../model/queue-composition'
import type { MetricValueProps } from '@/entities/metric'

type Value = MetricValueProps['value']
export function QueueComposition({
  all,
  step,
  onSelect,
  timeZone,
}: {
  all: [string, { A05?: Value; A10?: Value }][]
  step: string
  timeZone: string
  onSelect: (step: string) => void
}) {
  const active = useRef<HTMLButtonElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const center = useCallback(() => {
    const button = active.current
    const bars = container.current
    if (!button || !bars) return
    bars.scrollLeft =
      button.offsetLeft - (bars.clientWidth - button.offsetWidth) / 2
  }, [])
  useEffect(center, [step, center])
  useResizeObserver({ ref: container, onResize: center })
  const date = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone,
  })
  const rows = all
    .map(([start, v]) => ({
      start,
      parts: queueComposition(v.A05, v.A10),
      small: v.A10?.low_sample === true || v.A05?.low_sample === true,
    }))
    .reverse()
  const peak = rows.reduce(
    (max, row) => (row.parts ? Math.max(max, row.parts.total) : max),
    0,
  )
  if (!peak) return null
  const showUnknown = rows.some((row) => row.parts?.unknown)
  const current = rows.find((row) => row.start === step)?.parts
  return (
    <section className="cp-metric-section cp-queue-composition">
      <SectionTitle as="h3">Состав очереди</SectionTitle>
      <div className="cp-queue-composition__legend">
        <span>С ревьюером {current?.assigned}</span>
        <span>Без ревьюера {current?.without}</span>
        {showUnknown && <span>Неизвестно {current?.unknown}</span>}
      </div>
      <div ref={container} className="cp-queue-composition__bars">
        {rows.map(({ start, parts, small }) => {
          const day = date.format(new Date(start))
          const explanation =
            day +
            ' · ' +
            (parts
              ? 'С ревьюером ' +
                String(parts.assigned) +
                ', без ревьюера ' +
                String(parts.without) +
                ', неизвестно ' +
                String(parts.unknown) +
                (small ? ' · Малая выборка' : '')
              : 'Нет сопоставимых данных')
          return (
            <button
              key={start}
              ref={step === start ? active : null}
              type="button"
              aria-label={explanation}
              title={explanation}
              aria-pressed={start === step}
              onClick={() => {
                onSelect(start)
              }}
            >
              {parts ? (
                <span
                  className="cp-queue-composition__stack"
                  style={{ height: String((96 * parts.total) / peak) + 'px' }}
                >
                  <b>
                    {parts.total}
                    {small && '*'}
                  </b>
                  <i style={{ flex: parts.assigned }} />
                  <i style={{ flex: parts.without }} />
                  <i style={{ flex: parts.unknown }} />
                </span>
              ) : (
                <span>—</span>
              )}
              <span>{day}</span>
            </button>
          )
        })}
      </div>
      {rows.some((r) => r.small && r.parts) && <small>* Малая выборка</small>}
      {!current && <small>За выбранный шаг состав неизвестен.</small>}
    </section>
  )
}
