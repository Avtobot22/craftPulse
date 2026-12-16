import { SectionCard } from './section-card'
import type { ReactNode } from 'react'
import type { CheckExecution } from '@/shared/api'
import { FactBar } from './snapshot-facts'
import { EventJournal, JournalPlot } from './event-journal'
import type { JournalEntry } from './event-journal'
import './cloud-status.css'

export const cloudStatuses = new Map([
  ['queued', 'В очереди'],
  ['running', 'Проверяем'],
  ['submitted', 'Обрабатываем отчёты'],
  ['completed', 'Завершено'],
  ['partial', 'Частично'],
  ['failed', 'Ошибка'],
  ['cancelled', 'Отменено'],
])
export const cloudReasons = new Map([
  ['manual', 'Вручную'],
  ['default', 'Основная ветка'],
  ['push', 'Коммит'],
  ['request', 'PR / MR'],
  ['base', 'База сравнения PR / MR'],
  ['poll', 'Синхронизация'],
])

const tones = new Map<string, NonNullable<JournalEntry['tone']>>([
  ['partial', 'partial'],
  ['failed', 'issue'],
  ['cancelled', 'muted'],
  ['queued', 'muted'],
])

function byFrequency(values: string[]) {
  const counts = new Map<string, number>()
  for (const key of values) counts.set(key, (counts.get(key) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

export function CloudStatus({
  data,
  children,
}: {
  data: CheckExecution
  children?: ReactNode
}) {
  const runs = data.runs.filter(
    (r) => !(r.reason === 'poll' && r.status === 'queued'),
  )
  const triggers = byFrequency(
    runs.map((r) => cloudReasons.get(r.reason) ?? r.reason),
  )
  const repeated = byFrequency(
    runs.flatMap((r) =>
      (r.status === 'partial' || r.status === 'failed') && r.detail.trim()
        ? [r.detail.trim()]
        : [],
    ),
  ).filter(([, n]) => n > 1)
  const entries = runs.map((r, i) => {
    const tone = tones.get(r.status)
    const reason = cloudReasons.get(r.reason) ?? r.reason
    const details = [
      reason,
      r.scanned_services !== undefined &&
        'Проверено сервисов · ' + String(r.scanned_services),
      r.reused_services !== undefined &&
        'Готовых отчётов использовано · ' + String(r.reused_services),
    ]
      .filter(Boolean)
      .join('   /   ')
    return {
      id: JSON.stringify([r.repository, r.sha, r.created_at, r.reason, i]),
      at: r.created_at,
      state: cloudStatuses.get(r.status) ?? r.status,
      ...(tone ? { tone } : {}),
      title: [r.repository, r.sha.slice(0, 8)].filter(Boolean).join('  ·  '),
      note: (
        <>
          {details}
          {r.detail &&
            !(
              repeated[0]?.[0] === r.detail.trim() &&
              (r.status === 'partial' || r.status === 'failed')
            ) && <div>{r.detail}</div>}
        </>
      ),
    }
  })
  const common = repeated[0]
  const notice = common && (
    <div className="cp-cloud-repeat">
      <strong>
        {common[1]} из {runs.length}
      </strong>
      <div>
        <b>Самое частое сообщение о проблеме</b>
        <div>{common[0]}</div>
      </div>
    </div>
  )
  if (!children)
    return (
      <>
        {!data.available ? (
          <small>Сервер проверок недоступен</small>
        ) : (
          data.pending && <small>Ожидается запуск</small>
        )}
        {entries.length ? (
          <>
            {notice}
            <JournalPlot entries={entries} label="Последние запуски" />
          </>
        ) : (
          <small>Пока нет запусков.</small>
        )}
      </>
    )
  if (!entries.length)
    return (
      <SectionCard className="cp-cloud-panel" title="Последние запуски">
        {children}
      </SectionCard>
    )
  return (
    <EventJournal
      id="cloud-runs"
      label="Последние запуски"
      entries={entries}
      notice={notice}
      disclosure="Все запуски и профили"
      aside={
        <div className="cp-cloud-triggers">
          <strong>Причины всех запусков</strong>
          {triggers.map(([name, count]) => (
            <div key={name}>
              <span>{name}</span>
              <FactBar
                value={count}
                maximum={runs.length}
                kind="relative"
                label={name}
              />
              <b>{count}</b>
            </div>
          ))}
        </div>
      }
    >
      {children}
    </EventJournal>
  )
}
