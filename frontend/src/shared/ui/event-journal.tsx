import { useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useVisualMode } from '../lib/visual-mode'
import { Distribution } from './distribution'
import { DataTable } from './data-table'
import { HistoryDisclosure } from './inspection-history'
import { StatusTime } from './status-time'
import './event-journal.css'

export interface JournalEntry {
  id: string
  state: string
  title: string
  at?: string | null
  tone?: 'issue' | 'partial' | 'muted'
  note?: ReactNode
  amount?: number
}

const stamp = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})

// One mark is one observation. Identical times (e.g. push and PR) are distinct.
// Without reliable timestamps use counts only, never infer an event timeline.
export function JournalPlot({
  entries,
  label,
  aside,
}: {
  entries: readonly JournalEntry[]
  label: string
  aside?: ReactNode
}) {
  const [picked, pick] = useState<string>()
  const [filter, filterBy] = useState<string>()
  const groups = new Map<
    string,
    { count: number; tone: JournalEntry['tone'] }
  >()
  for (const e of entries) {
    const group = groups.get(e.state)
    if (group) group.count++
    else groups.set(e.state, { count: 1, tone: e.tone })
  }
  const variants = new Map(
    [...groups].filter(([, g]) => !g.tone).map(([name], i) => [name, i % 4]),
  )
  const active =
    filter && groups.has(filter) && groups.size > 1 ? filter : undefined
  const rows = entries.filter((e) => !active || e.state === active)
  const dated = entries.every((e) => e.at && Number.isFinite(Date.parse(e.at)))
  if (dated)
    rows
      .reverse()
      .sort((a, b) => Date.parse(a.at ?? '') - Date.parse(b.at ?? ''))
  const selected =
    rows.find((e) => e.id === picked) ?? (dated ? rows.at(-1) : rows[0])
  if (!selected) return null
  const index = rows.indexOf(selected)
  const previous = rows[index - 1],
    next = rows[index + 1]
  const windowSize = 20
  const end = Math.min(
    rows.length,
    Math.max(
      windowSize,
      rows.length -
        Math.floor((rows.length - 1 - index) / windowSize) * windowSize,
    ),
  )
  const shown = rows.slice(Math.max(0, end - windowSize), end)
  const first = shown[0],
    last = shown.at(-1)
  const maximum = rows.reduce((max, e) => Math.max(max, e.amount ?? 0), 0)
  const chart = dated && rows.length > 1
  const variable =
    maximum > 0 && rows.every((e) => e.amount !== undefined && e.amount >= 0)
  const groupButtons = [...groups].sort((a, b) => b[1].count - a[1].count)
  return (
    <div className="cp-journal__plot" role="group" aria-label={label}>
      <div className="cp-journal__layout" data-aside={!!aside}>
        <div className="cp-journal__main">
          <Distribution
            label="Фильтр событий"
            view={dated ? 'legend' : 'bars'}
            selected={active}
            disabled={groups.size === 1}
            parts={groupButtons.map(([name, group]) => ({
              key: name,
              label: name,
              ...group,
              variant: variants.get(name),
              accessibleName: name + ' ' + String(group.count),
            }))}
            onSelect={(name) => {
              filterBy(active === name ? undefined : name)
              pick(undefined)
            }}
          >
            {groups.size > 1 && (
              <button
                type="button"
                aria-pressed={!active}
                onClick={() => {
                  filterBy(undefined)
                  pick(undefined)
                }}
              >
                Все <b>{entries.length}</b>
              </button>
            )}
          </Distribution>
          {chart && first?.at && last?.at && (
            <>
              <div className="cp-journal__caption">
                {variable
                  ? 'Высота столбца показывает срок'
                  : 'Одна отметка — одна запись'}
                {rows.length > windowSize &&
                  ' · ' +
                    String(end - shown.length + 1) +
                    '–' +
                    String(end) +
                    ' из ' +
                    String(rows.length)}
              </div>
              <div
                className="cp-journal__strip"
                data-variable={variable}
                role="group"
                aria-label="По порядку событий, от ранних к поздним"
              >
                {shown.map((e) => {
                  const hint = [
                    e.at && stamp.format(Date.parse(e.at)) + ' UTC',
                    e.state,
                    e.title,
                  ].join(' · ')
                  return (
                    <button
                      key={e.id}
                      type="button"
                      data-tone={e.tone}
                      data-variant={variants.get(e.state)}
                      title={hint}
                      aria-label={hint}
                      aria-pressed={e === selected}
                      tabIndex={e === selected ? 0 : -1}
                      onClick={() => {
                        pick(e.id)
                      }}
                      onKeyDown={(event) => {
                        const target = {
                          ArrowLeft: previous,
                          ArrowRight: next,
                          Home: rows[0],
                          End: rows.at(-1),
                        }[event.key]
                        if (!target) return
                        event.preventDefault()
                        const strip = event.currentTarget.parentElement
                        pick(target.id)
                        requestAnimationFrame(() =>
                          strip
                            ?.querySelector<HTMLButtonElement>(
                              'button[aria-pressed=true]',
                            )
                            ?.focus(),
                        )
                      }}
                    >
                      <span
                        style={
                          variable
                            ? {
                                height:
                                  String((100 * (e.amount ?? 0)) / maximum) +
                                  '%',
                              }
                            : undefined
                        }
                      />
                    </button>
                  )
                })}
              </div>
              <div className="cp-journal__range">
                <span>{stamp.format(Date.parse(first.at))}</span>
                <span>UTC</span>
                <span>{stamp.format(Date.parse(last.at))}</span>
              </div>
            </>
          )}
        </div>
        {aside}
      </div>
      <div className="cp-journal__selection">
        <div aria-live="polite" aria-atomic="true">
          <div className="cp-journal__title">
            <strong>{selected.title}</strong>
            <span data-tone={selected.tone}>{selected.state}</span>
            {selected.at && <StatusTime value={selected.at} />}
          </div>
          {selected.note && (
            <div className="cp-journal__note">{selected.note}</div>
          )}
        </div>
        {rows.length > 1 && (
          <div className="cp-journal__controls">
            <Button
              view="outlined"
              size="m"
              type="button"
              aria-label="Предыдущая запись"
              disabled={!previous}
              onClick={() => {
                pick(previous?.id)
              }}
            >
              <Icon data={ChevronLeft} />
            </Button>
            <span>
              {index + 1} из {rows.length}
            </span>
            <Button
              view="outlined"
              size="m"
              type="button"
              aria-label="Следующая запись"
              disabled={!next}
              onClick={() => {
                pick(next?.id)
              }}
            >
              <Icon data={ChevronRight} />
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

export function EventJournal({
  id,
  label,
  entries,
  children,
  disclosure = 'Таблица событий',
  aside,
  notice,
  initiallyOpen = false,
}: {
  id: string
  label: string
  entries: readonly JournalEntry[]
  children: ReactNode
  disclosure?: string
  aside?: ReactNode
  notice?: ReactNode
  initiallyOpen?: boolean
}) {
  const visual = useVisualMode()
  if (!visual || !entries.length) return <>{children}</>
  return (
    <div className="cp-journal">
      <div className="cp-journal__heading">
        <strong>{label}</strong>
        <span>Загружено · {entries.length}</span>
      </div>
      {notice}
      <JournalPlot entries={entries} label={label} aside={aside} />
      <JournalRecords
        id={id}
        initiallyOpen={initiallyOpen}
        standalone={false}
        label={disclosure + ' (' + String(entries.length) + ')'}
      >
        {children}
      </JournalRecords>
    </div>
  )
}

// For pages that already have a time chart, keep one visualization and
// collapse just its source rows. Preserve the disclosure on history return.
export function JournalRecords({
  id,
  label,
  children,
  standalone = true,
  initiallyOpen = false,
}: {
  id: string
  label: string
  children: ReactNode
  standalone?: boolean
  initiallyOpen?: boolean
}) {
  const visual = useVisualMode()
  if (!visual) return <>{children}</>
  return (
    <HistoryDisclosure
      disclosureId={'journal-' + id}
      initiallyOpen={initiallyOpen}
      className={
        standalone
          ? 'cp-journal__records cp-journal__standalone'
          : 'cp-journal__records'
      }
    >
      <summary>{label}</summary>
      {children}
    </HistoryDisclosure>
  )
}

export function JournalTable({
  table,
  children,
  ...journal
}: ComponentProps<typeof EventJournal> & {
  table: Omit<ComponentProps<typeof DataTable>, 'children'>
}) {
  return (
    <EventJournal {...journal}>
      <DataTable {...table}>{children}</DataTable>
    </EventJournal>
  )
}

export function JournalList({
  as: List = 'ul',
  className,
  listLabel,
  children,
  ...journal
}: ComponentProps<typeof EventJournal> & {
  as?: 'ol' | 'ul'
  className?: string
  listLabel?: string
}) {
  return (
    <EventJournal {...journal}>
      <List className={className} aria-label={listLabel}>
        {children}
      </List>
    </EventJournal>
  )
}
