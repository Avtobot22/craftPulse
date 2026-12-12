import { useId, useState } from 'react'
import { generatePath, Link } from 'react-router'
import type { TaskDeliveryPaths } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'
import './task-debt.css'

type Point = NonNullable<TaskDeliveryPaths['debt_history']>[number]
const signed = (n: number) => (n > 0 ? '+' + String(n) : String(n))
function series(rows: Point[]) {
  let balance = 0
  return rows.map((row) => {
    const delta = row.introduced - row.resolved
    balance += delta
    return { ...row, delta, balance }
  })
}

export function TaskDebt({
  data,
  link,
}: {
  data: TaskDeliveryPaths
  link: ScopeLink
}) {
  const title = useId()
  const [selected, select] = useState<string>()
  const points = series(data.debt_history ?? [])
  const missing = data.debt_unavailable ?? 0
  const current =
    points.find((p) => p.merge_request_id === selected) ?? points.at(-1)
  const last = points.at(-1)
  if (!current || !last)
    return missing > 0 ? (
      <p>
        Для истории технического долга пока нет сопоставимых проверок кода.
        Слияний без сравнения · {missing}
      </p>
    ) : null
  const scale = Math.max(1, ...points.map((p) => Math.abs(p.balance)))
  const y = (n: number) => 82 - (70 * n) / scale
  const x = (i: number) => 12 + ((i + 1) * 696) / points.length
  const coords = points.map((p, i) => String(x(i)) + ',' + String(y(p.balance)))
  const sum = (field: 'introduced' | 'resolved') =>
    points.reduce((n, p) => n + p[field], 0)
  const index = points.indexOf(current)
  const state = (n: number) => (n < 0 ? 'better' : n > 0 ? 'worse' : 'same')
  return (
    <section className="cp-task-debt" aria-labelledby={title}>
      <header>
        <h3 id={title}>Технический долг по задачам</h3>
        <strong data-change={state(last.balance)}>
          Баланс {signed(last.balance)}
        </strong>
      </header>
      <p>
        Замечания анализа кода в слитых MR за период. Линия показывает
        накопленное изменение от нуля по порядку слияний.
      </p>
      <div className="cp-task-debt__stats">
        <span>Слияний · {points.length}</span>
        <span data-change="worse">Новых · {sum('introduced')}</span>
        <span data-change="better">Устранено · {sum('resolved')}</span>
      </div>
      <div className="cp-task-debt__plot">
        <svg
          viewBox="0 0 720 164"
          preserveAspectRatio="none"
          role="img"
          aria-label={
            'Изменение числа замечаний по слияниям. Итог ' +
            signed(last.balance)
          }
        >
          <path
            d="M12 12H708 M12 152H708"
            stroke="var(--g-color-line-generic)"
            strokeDasharray="4 5"
          />
          <path d="M12 82H708" stroke="var(--g-color-line-generic)" />
          <polyline
            points={'12,82 ' + coords.join(' ')}
            stroke="var(--g-color-text-primary)"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
            fill="none"
            strokeLinejoin="round"
          />
          <line
            x1={x(index)}
            x2={x(index)}
            y1="6"
            y2="158"
            stroke="var(--g-color-text-secondary)"
            strokeDasharray="3 4"
          />
        </svg>
        <div className="cp-task-debt__scale" aria-hidden="true">
          <span>+{scale}</span>
          <span>0</span>
          <span>−{scale}</span>
        </div>
        {points.map((p, i) => (
          <button
            type="button"
            className="cp-task-debt__point"
            key={p.merge_request_id}
            data-change={state(p.delta)}
            aria-pressed={p === current}
            style={{
              left: String(x(i) / 7.2) + '%',
              top: String((y(p.balance) * 100) / 164) + '%',
            }}
            aria-label={
              shortDate(p.merged_at) +
              ' · ' +
              p.tasks
                .map((t) => t.display_key ?? t.title ?? 'Задача')
                .join(', ') +
              ' · ' +
              signed(p.delta)
            }
            onClick={() => {
              select(p.merge_request_id)
            }}
          />
        ))}
      </div>
      <div className="cp-task-debt__nav">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => {
            select(points[index - 1]?.merge_request_id)
          }}
          aria-label="Предыдущее слияние"
        >
          ←
        </button>
        <span>
          {shortDate(current.merged_at)} · {index + 1} из {points.length}
        </span>
        <button
          type="button"
          disabled={index === points.length - 1}
          onClick={() => {
            select(points[index + 1]?.merge_request_id)
          }}
          aria-label="Следующее слияние"
        >
          →
        </button>
      </div>
      <div className="cp-task-debt__detail" aria-live="polite">
        <div>
          {current.tasks.map((task) => (
            <Link
              key={task.id}
              to={link(
                generatePath(routePaths.taskDetail, { taskId: task.id }),
              )}
            >
              {[task.display_key, task.title].filter(Boolean).join(' · ') ||
                'Задача'}
            </Link>
          ))}
        </div>
        <span data-change={state(current.delta)}>
          Изменение {signed(current.delta)}
        </span>
        <span>
          Новых {current.introduced} · устранено {current.resolved}
        </span>
        <Link
          to={link(
            generatePath(routePaths.mergeRequestSummary, {
              mr: current.merge_request_id,
            }),
            { head_sha: current.head_sha },
          )}
        >
          Сводка MR
        </Link>
      </div>
      <small>
        Один MR учитывается один раз, даже если связан с несколькими задачами.
        Учитываются только полностью сопоставимые проверки кода в доступной
        выборке.{missing > 0 && ' Слияний без сравнения · ' + String(missing)}
      </small>
    </section>
  )
}
