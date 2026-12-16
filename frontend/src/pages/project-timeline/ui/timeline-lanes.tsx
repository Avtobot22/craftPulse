import { SectionTitle } from '@/shared/ui'
import { CodePullRequest, FileText, ListCheck, Play } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useContext } from 'react'
import type { CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ProjectTimelineParams, TimelineEvent } from '@/shared/api'
import { DisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import './timeline-lanes.css'

const day = 86_400_000
const lanes = [
  { kind: 'task', label: 'Задачи', icon: ListCheck },
  { kind: 'merge_request', label: 'Ревью и MR', icon: CodePullRequest },
  { kind: 'pipeline', label: 'Сборки CI', icon: Play },
  { kind: 'document', label: 'Документы', icon: FileText },
] as const
export function TimelineLanes({
  events,
  params,
  partial,
  hasMore,
}: {
  events: TimelineEvent[]
  params: ProjectTimelineParams
  partial: boolean
  hasMore: boolean
}) {
  const clock = useContext(DisplayTimeFormatter)
  const timeZone = clock?.resolvedOptions().timeZone ?? 'UTC'
  const stamp = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  })
  const dateTick = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
  })
  const timeTick = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  })

  const [search] = useSearchParams()
  const start = Date.parse(params.from)
  const end = Date.parse(params.to)
  const duration = end - start
  const days = duration / day
  // Whole multi-day ranges use calendar days when possible; a single day uses four-hour slots.
  const columns =
    Number.isInteger(days) && days > 1 && days <= 7
      ? days
      : Math.min(6, Math.max(1, Math.floor(duration / 60000)))
  const buckets = Array.from({ length: columns }, (_, i) => ({
    from: start + Math.ceil((duration * i) / columns),
    to: start + Math.ceil((duration * (i + 1)) / columns),
    counts: new Map<string, number>(),
  }))
  for (const event of events) {
    const time = Date.parse(event.event_time)
    if (time < start || time >= end) continue
    const bucket = buckets[Math.floor(((time - start) * columns) / duration)]
    if (!bucket) continue
    const kind =
      event.object.kind === 'attempt' ? 'pipeline' : event.object.kind
    bucket.counts.set(kind, (bucket.counts.get(kind) ?? 0) + 1)
  }
  const visible = lanes.filter(
    (lane) => !params.object_kind || lane.kind === params.object_kind,
  )
  const maximum = Math.max(
    1,
    ...buckets.flatMap((bucket) =>
      visible.map((lane) => bucket.counts.get(lane.kind) ?? 0),
    ),
  )
  function intervalLink(from: number, to: number, kind?: string) {
    const query = new URLSearchParams(search)
    query.delete('cursor')
    query.delete('date')
    query.delete('daily')
    query.set('from', new Date(from).toISOString())
    query.set('to', new Date(to).toISOString())
    if (kind) query.set('object_kind', kind)
    return { search: query.toString(), hash: kind ? '#timeline-results' : '' }
  }

  return (
    <figure
      className="cp-surface cp-timeplot"
      aria-labelledby="timeline-plot-title"
      style={{ '--time-columns': columns } as CSSProperties}
    >
      <figcaption className="cp-timeplot__heading">
        <div>
          <SectionTitle id="timeline-plot-title">
            Активность по времени
          </SectionTitle>
          <p>
            <time dateTime={params.from}>{stamp.format(start)}</time> —{' '}
            <time dateTime={params.to}>{stamp.format(end)}</time>
          </p>
        </div>
        {duration <= day && (
          <Button
            component={Link}
            role="link"
            view="outlined"
            to={intervalLink(end - 7 * day, end)}
          >
            Показать 7 дней
          </Button>
        )}
      </figcaption>
      <div className="cp-timeplot__axis" aria-hidden="true">
        <span>Начало интервала</span>
        <div className="cp-timeplot__slots">
          {buckets.map(({ from }) => (
            <span key={from}>
              {(duration / columns >= day ? dateTick : timeTick).format(from)}
              {duration / columns < day &&
                dateTick.format(start) !== dateTick.format(end - 1) && (
                  <small>{dateTick.format(from)}</small>
                )}
            </span>
          ))}
        </div>
      </div>
      {visible.map(({ kind, label, icon }) => (
        <div key={kind} className="cp-timeplot__lane" data-kind={kind}>
          <div className="cp-timeplot__label">
            <Icon data={icon} size={16} />
            {label}
          </div>
          <ol
            className="cp-timeplot__slots cp-timeplot__track"
            aria-label={label}
          >
            {buckets.map(({ from, to, counts }) => {
              const count = counts.get(kind) ?? 0
              const range = stamp.format(from) + ' — ' + stamp.format(to)
              return (
                <li key={from}>
                  {count ? (
                    <Link
                      className="cp-timeplot__point"
                      to={intervalLink(from, to, kind)}
                      style={
                        {
                          '--diameter':
                            String(23 + 15 * Math.sqrt(count / maximum)) + 'px',
                        } as CSSProperties
                      }
                      title={range}
                      aria-label={
                        label + ' · ' + range + ' · событий ' + String(count)
                      }
                    >
                      {count}
                    </Link>
                  ) : (
                    <span
                      className="cp-timeplot__empty"
                      aria-label={
                        range + (partial ? ' · нет данных' : ' · событий 0')
                      }
                    >
                      {partial ? '—' : '0'}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      ))}
      <p className="cp-timeplot__hint">
        Число в круге — события за интервал. Нажмите на круг, чтобы открыть их в
        ленте.
        {hasMore && ' Кнопка «Ещё» под лентой добавит события на график.'}
        {partial &&
          ' Показаны доступные записи. Прочерк означает, что полнота данных не подтверждена.'}
      </p>
    </figure>
  )
}
