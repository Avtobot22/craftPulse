import { expect, it } from 'vitest'
import type { TimelineEvent } from '@/shared/api'
import { reviewHistory } from './history-review'

function event(id: string, kind: string, hour: number): TimelineEvent {
  return {
    id: id + kind,
    object: {
      kind: 'merge_request',
      id,
      display_key: null,
      title: id,
      source_url: null,
    },
    actor: { account_id: null, display_name: null, kind: 'human' },
    event_kind: kind,
    field: null,
    before_value: null,
    after_value: null,
    late: true,
    observed_via: 'import',
    event_time: new Date(Date.UTC(2026, 3, 7, hour)).toISOString(),
    event_offset_seconds: 0,
    observed_at: '2026-12-03T00:00:00Z',
  }
}

it('separates the observed review durations and the open queue at its first maximum', () => {
  const rows = [
    event('A', 'ready', 8),
    event('A', 'reviewer_assigned', 10),
    event('B', 'ready', 9),
    event('A', 'review', 12),
    event('C', 'ready', 12),
    event('B', 'closed', 13),
    event('C', 'review', 18),
    event('D', 'approval', 10),
  ]
  const q = reviewHistory(rows.reverse(), '2026-05-01T00:00:00Z')
  expect(q.ready).toBe(3)
  expect(q.reviewed).toBe(2)
  expect(q.median).toBe(5)
  expect(q.peak).toBe(2)
  expect(q.atPeak.map((r) => r.id).sort()).toEqual(['A', 'B'])
  expect(q.atPeak.find((r) => r.id === 'A')?.assigned).toBe(
    '2026-04-07T10:00:00.000Z',
  )
})
