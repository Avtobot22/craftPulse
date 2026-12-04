import type { TimelineEvent } from '@/shared/api'

export function reviewHistory(events: TimelineEvent[], end: string) {
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of events) {
    const group = groups.get(event.object.id)
    if (group) group.push(event)
    else groups.set(event.object.id, [event])
  }
  const waits = []
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.event_time) - Date.parse(b.event_time))
    const ready = group.find((e) => e.event_kind === 'ready')
    if (!ready) continue
    const since = Date.parse(ready.event_time)
    const next = group.filter((e) => Date.parse(e.event_time) >= since)
    const stop = next.find((e) =>
      ['review', 'approval', 'draft', 'merged', 'closed'].includes(
        e.event_kind,
      ),
    )
    const reviewed =
      stop?.event_kind === 'review' || stop?.event_kind === 'approval'
    const until = Date.parse(stop?.event_time ?? end)
    const assigned = next.find(
      (e) =>
        e.event_kind === 'reviewer_assigned' &&
        Date.parse(e.event_time) <= until,
    )
    waits.push({
      id: ready.object.id,
      name: ready.object.title ?? ready.object.display_key ?? 'MR',
      since,
      until,
      assigned: assigned?.event_time,
      review: reviewed ? stop.event_time : undefined,
    })
  }
  const boundaries = waits
    .filter((w) => w.until > w.since)
    .flatMap((w) => [
      { at: w.since, delta: 1 },
      { at: w.until, delta: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.delta - b.delta)
  let active = 0,
    peak = 0,
    peakAt = 0
  for (const p of boundaries) {
    active += p.delta
    if (active > peak) {
      peak = active
      peakAt = p.at
    }
  }
  const hours = waits
    .filter((w) => w.review)
    .map((w) => (w.until - w.since) / 3600000)
    .sort((a, b) => a - b)
  const middle = Math.floor(hours.length / 2)
  const median = hours.length
    ? ((hours[middle] ?? 0) +
        (hours[Math.floor((hours.length - 1) / 2)] ?? 0)) /
      2
    : null
  return {
    peak,
    peakAt,
    median,
    reviewed: hours.length,
    ready: waits.length,
    atPeak: waits
      .filter((w) => w.since <= peakAt && peakAt < w.until)
      .sort((a, b) => b.until - b.since - (a.until - a.since)),
  }
}
