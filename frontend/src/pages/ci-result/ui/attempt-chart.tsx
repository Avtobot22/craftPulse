import { SectionTitle } from '@/shared/ui'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { Attempt } from '@/entities/check-report'
import { contractLabel, contractLabels } from '@/shared/config'
import { jobPath, configParam, jobPipelineParam } from '../model/pipeline'

export function AttemptChart({
  attempts,
  pipelineId,
  partial,
}: {
  attempts: Attempt[]
  pipelineId: string
  partial: boolean
}) {
  const [params] = useSearchParams()
  const [errorsOnly, setErrorsOnly] = useState(false)
  const timed = attempts
    .flatMap((a) => {
      if (!a.started_at || !a.finished_at) return []
      const start = Date.parse(a.started_at),
        end = Date.parse(a.finished_at)
      return end >= start ? [{ a, start, end }] : []
    })
    .sort((a, b) => a.start - b.start)
  const from = timed[0]?.start
  if (from === undefined)
    return <small>Для графика нужны время начала и завершения заданий.</small>
  const end = Math.max(...timed.map((t) => t.end))
  const elapsed = Math.max(1, end - from)
  const sec = (ms: number) => String(Math.round(ms / 1000)) + ' с'
  const failed = timed.filter((t) => t.a.outcome === 'failed')
  const first = failed.slice().sort((x, y) => x.end - y.end)[0]
  return (
    <div className="pv-card pv-compact pv-waterfall">
      <div className="pv-between">
        <SectionTitle as="h3">Параллельные задания</SectionTitle>
        <button
          className="pv-text"
          onClick={() => {
            setErrorsOnly(!errorsOnly)
          }}
          aria-pressed={errorsOnly}
        >
          {errorsOnly
            ? 'Все попытки'
            : 'Только ошибки · ' + String(failed.length)}
        </button>
      </div>
      <small>
        От первого старта до последнего завершения · {sec(end - from)} · с
        повторами
      </small>
      {first && (
        <b>
          Первая ошибка на графике · {first.a.job_key} · +
          {sec(first.end - from)}
        </b>
      )}
      {(partial || timed.length < attempts.length) && (
        <small>
          Только загруженные попытки с обеими отметками времени · {timed.length}
        </small>
      )}
      {(errorsOnly ? failed : timed).map(({ a, start, end }) => {
        const next = new URLSearchParams(params)
        next.set(configParam, a.config_fingerprint)
        next.set(jobPipelineParam, a.pipeline_id ?? pipelineId)
        next.set('attempt_id', a.id)
        const status = contractLabel(contractLabels.ciOutcome, a.outcome)
        const title =
          status + ' · +' + sec(start - from) + ' … +' + sec(end - from)
        return (
          <Link
            key={a.id}
            className="pv-line"
            title={title}
            to={{
              pathname: jobPath(pipelineId, a.job_key),
              search: next.toString(),
            }}
          >
            <span>
              {a.job_key} · {a.attempt_no}
              <small> · {status}</small>
            </span>
            <span className="pv-track">
              <i
                className={
                  a.outcome === 'success'
                    ? 'pv-ok'
                    : a.outcome === 'failed'
                      ? 'pv-bad'
                      : 'pv-dim'
                }
                style={{
                  left: String((100 * (start - from)) / elapsed) + '%',
                  width: String((100 * (end - start)) / elapsed) + '%',
                }}
              />
            </span>
            <b>{sec(end - start)}</b>
          </Link>
        )
      })}
    </div>
  )
}
