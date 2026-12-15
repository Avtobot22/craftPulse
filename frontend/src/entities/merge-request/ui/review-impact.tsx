import type { components, OpenCodes } from '@/shared/api'
import { technicalLabels, contractLabel } from '@/shared/config'
import './review-impact.css'

type Summary = OpenCodes<components['schemas']['MergeRequestSummary']>
type Row = NonNullable<Summary['review_impact']>[number]
const reasons = new Map([
  ['base_scan_missing', 'нет проверки базового коммита'],
  ['scan_missing', 'нет отчёта'],
  ['scan_failed', 'проверка завершилась ошибкой'],
  ['scan_incomplete', 'неполный анализ'],
  ['import_failed', 'отчёт отклонён'],
  ['scope_changed', 'изменилась область проверки'],
  ['rules_changed', 'изменились правила или версия инструмента'],
  ['profile_changed', 'сменился профиль'],
  ['db_changed', 'обновилась база уязвимостей'],
  ['identity_uncertain', 'не все находки удалось сопоставить'],
])
function explanation(row: Row) {
  const labels = row.reasons.map(
    (reason) => reasons.get(reason) ?? 'нет сопоставимых данных',
  )
  return [...new Set(labels)].join(', ') || 'недостаточно данных для сравнения'
}

function Comparison({ row, max }: { row: Row; max: number }) {
  return (
    <li className="cp-impact__row">
      <div>
        <strong>
          {contractLabel(technicalLabels.analysisKind, row.analysis_kind)}
        </strong>
        <small>
          Полных отчётов · {row.complete} из {row.expected} · Сопоставлено{' '}
          {row.comparable} из {row.expected}
          {row.reused
            ? ' · повторно использовано отчётов ' + String(row.reused)
            : ''}
          {row.comparable < row.expected ? ' · ' + explanation(row) : ''}
        </small>
      </div>
      {row.comparable > 0 ? (
        <div className="cp-impact__bars">
          <span className="cp-impact__gain">
            <i style={{ width: String((100 * row.resolved) / max) + '%' }} />
            <b>Устранено {row.resolved}</b>
          </span>
          <span className="cp-impact__loss">
            <i style={{ width: String((100 * row.introduced) / max) + '%' }} />
            <b>Новых {row.introduced}</b>
          </span>
        </div>
      ) : (
        <span>Без сравнения</span>
      )}
      <small>
        {row.comparable > 0 && (
          <>
            <span>
              Было {row.persisting + row.resolved} → стало{' '}
              {row.persisting + row.introduced}
            </span>
            <span>Сохранилось {row.persisting}</span>
          </>
        )}
        {row.accepted > 0 && <span>Исключений {row.accepted}</span>}
      </small>
    </li>
  )
}

function FunctionChanges({ summary: s }: { summary: Summary }) {
  const up = s.change?.complexity_increased_functions
  const down = s.simplified_functions
  if (up?.value == null || down?.value == null) return null
  const changes = s.function_impact ?? []
  const peak = Math.max(
    1,
    ...changes.map((fn) => Math.abs(fn.after - fn.before)),
  )
  return (
    <div className="cp-impact__functions">
      <strong>Сложность функций</strong>
      <p>
        Стали проще · {down.value} · Стали сложнее · {up.value}
        {s.added_functions?.value != null && (
          <> · Новых · {s.added_functions.value}</>
        )}
        {up.state === 'PROVISIONAL' && ' · оценка неполная'}
      </p>
      {changes.length > 0 && (
        <details>
          <summary>Где сильнее всего изменилась сложность</summary>
          <p>
            До 10 функций с наибольшим изменением цикломатической сложности.
            Новые функции считаем отдельно.
          </p>
          <ol>
            {changes.map((fn, index) => {
              const delta = fn.after - fn.before
              return (
                <li key={String(index) + fn.path}>
                  <span>
                    <strong>{fn.name}</strong>
                    <small>{fn.path}</small>
                  </span>
                  <span aria-hidden="true" className="cp-impact__axis">
                    <i
                      data-better={delta < 0}
                      style={{
                        width: String((Math.abs(delta) * 50) / peak) + '%',
                      }}
                    />
                  </span>
                  <span>
                    {fn.before} → {fn.after}{' '}
                    <b>
                      ({delta > 0 ? '+' : ''}
                      {delta})
                    </b>
                  </span>
                </li>
              )
            })}
          </ol>
        </details>
      )}
    </div>
  )
}

export function ReviewImpact({
  summary: s,
  compact = false,
}: {
  summary: Summary
  compact?: boolean
}) {
  const rows = s.review_impact ?? []
  if (
    s.status !== 'ready' ||
    (!rows.length && s.simplified_functions?.value == null)
  )
    return null
  const sum = (
    key: 'introduced' | 'resolved' | 'expected' | 'comparable' | 'complete',
  ) => rows.reduce((total, row) => total + row[key], 0)
  const compared = sum('comparable')
  const expected = sum('expected')
  const introduced = sum('introduced')
  const resolved = sum('resolved')
  const peak = Math.max(
    1,
    ...rows.flatMap((row) => [row.introduced, row.resolved]),
  )
  const partial =
    compared < expected || s.access_limited || s.pipeline_state !== 'complete'
  const heading = compact
    ? 'Результат связанного изменения'
    : 'Что изменилось в проверках'
  return (
    <section
      className={'cp-impact' + (compact ? ' cp-impact--compact' : '')}
      aria-label={heading}
    >
      <header>
        <strong>{heading}</strong>
        <code>
          {s.base_sha && s.base_sha.slice(0, 8) + ' → '}
          {s.head_sha.slice(0, 8)}
        </code>
      </header>
      {rows.length > 0 && (
        <>
          {compared > 0 && s.base_sha ? (
            <div className="cp-impact__totals">
              <strong>Новых находок · {introduced}</strong>
              <strong>Устранено · {resolved}</strong>
              <span>
                Сопоставлено {compared} из {expected}
              </span>
            </div>
          ) : (
            <p>
              Пока нет сопоставимых проверок. Получено полных отчётов ·{' '}
              {sum('complete')} из {expected}.
            </p>
          )}
          {s.ci?.outcome === 'success' && introduced > 0 && (
            <p className="cp-impact__note">
              CI прошёл, но появились новые находки. Проверьте их перед
              слиянием.
            </p>
          )}
          {partial && compared > 0 && (
            <p>Итоги охватывают только доступные сопоставимые проверки.</p>
          )}
          {!compact && (
            <ul>
              {rows.map((row) => (
                <Comparison key={row.analysis_kind} row={row} max={peak} />
              ))}
            </ul>
          )}
        </>
      )}
      <FunctionChanges summary={s} />
      {compact && compared > 0 && (
        <small>
          Находки анализаторов требуют проверки и сами по себе не подтверждают
          баг.
        </small>
      )}
    </section>
  )
}
