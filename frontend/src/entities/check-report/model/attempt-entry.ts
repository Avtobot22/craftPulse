import { contractLabels, contractLabel } from '@/shared/config'
import type { JournalEntry } from '@/shared/ui'
import type { Attempt } from './ci-attempts'

export function attemptEntry(a: Attempt): JournalEntry {
  const reason = a.failure_kind
    ? contractLabel(contractLabels.failureKind, a.failure_kind)
    : undefined
  return {
    id: a.id,
    title: a.job_key + ' · попытка № ' + String(a.attempt_no),
    at: a.started_at,
    state: contractLabel(contractLabels.ciOutcome, a.outcome),
    ...(a.outcome === 'failed'
      ? { tone: 'issue' }
      : a.outcome === 'skipped' || a.outcome === 'canceled'
        ? { tone: 'muted' }
        : {}),
    note: [
      a.duration_seconds !== null
        ? String(a.duration_seconds) + ' с'
        : 'Длительность неизвестна',
      a.runner_class,
      reason,
      a.allow_failure && a.outcome === 'failed' && 'Разрешённое падение',
    ]
      .filter(Boolean)
      .join(' · '),
  }
}
