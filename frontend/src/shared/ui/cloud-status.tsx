import { useState } from 'react'
import type { CheckExecution } from '@/shared/api'
import { StatusTime } from './status-time'

export function CloudStatus({ data }: { data: CheckExecution }) {
  const [active, pick] = useState<string>()
  const runs = data.runs.filter(
    (r) => !(r.reason === 'poll' && r.status === 'queued'),
  )
  const groups = [
    { name: 'В очереди', states: ['queued'], color: 'pv-dim' },
    { name: 'В работе', states: ['running', 'submitted'], color: 'pv-ink' },
    { name: 'Успех', states: ['completed'], color: 'pv-ok' },
    { name: 'Частично', states: ['partial'], color: 'pv-hatch' },
    { name: 'Ошибки', states: ['failed'], color: 'pv-bad' },
    { name: 'Отменены', states: ['cancelled'], color: 'pv-dim' },
  ].map((g) => ({
    ...g,
    rows: runs.filter((r) => g.states.includes(r.status)),
  }))
  const selected = groups.find((g) => g.name === active)
  return (
    <div className="pv-cloud">
      <small>
        {!data.available
          ? 'Сервер проверок недоступен'
          : data.pending
            ? 'Ожидается запуск'
            : 'Последние запуски'}{' '}
        ({runs.length})
      </small>
      {groups
        .filter(
          (g) =>
            g.rows.length ||
            g === selected ||
            g.name === 'В очереди' ||
            g.name === 'В работе',
        )
        .map((g) => (
          <button
            key={g.name}
            className="pv-line"
            aria-pressed={g === selected}
            onClick={() => {
              pick(g === selected ? undefined : g.name)
            }}
          >
            <span>{g.name}</span>
            <span className="pv-track">
              <i
                className={g.color}
                style={{
                  width:
                    String((100 * g.rows.length) / Math.max(1, runs.length)) +
                    '%',
                }}
              />
            </span>
            <b>{g.rows.length}</b>
          </button>
        ))}
      {selected && (
        <div className="pv-list">
          {selected.rows.length ? (
            selected.rows.map((r, i) => (
              <div key={i}>
                <strong>
                  {r.repository} {r.sha.slice(0, 8)}
                </strong>
                <StatusTime value={r.created_at} />
                {r.detail && <small>{r.detail}</small>}
              </div>
            ))
          ) : (
            <small>Таких запусков в выборке нет</small>
          )}
        </div>
      )}
    </div>
  )
}
