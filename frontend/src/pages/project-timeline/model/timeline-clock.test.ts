import { expect, it } from 'vitest'
import { createDisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import { localInput, localInstant } from './timeline-clock'
import { dayWindow, readTimelineSearch } from './timeline-search'

const berlin = createDisplayTimeFormatter('Europe/Berlin')
const moscow = createDisplayTimeFormatter('Europe/Moscow')

it('uses the account date for today and the as-of timestamp', () => {
  const now = new Date('2026-10-01T22:30:00Z')
  const search = readTimelineSearch(new URLSearchParams(), now, moscow)
  expect(search.today).toBe('2026-10-02')
  expect(search.params).toMatchObject({
    from: '2026-10-01T21:00:00.000Z',
    to: '2026-10-02T21:00:00.000Z',
  })
  const asOf = new URLSearchParams({ as_of: '2026-09-10T23:59:59Z' })
  expect(readTimelineSearch(asOf, now, moscow).draft.date).toBe('2026-09-11')
})

it('uses both local midnights across 23 and 25 hour days', () => {
  expect(dayWindow('2026-03-29', berlin)).toEqual({
    from: '2026-03-28T23:00:00.000Z',
    to: '2026-03-29T22:00:00.000Z',
  })
  expect(dayWindow('2026-10-25', berlin)).toEqual({
    from: '2026-10-24T22:00:00.000Z',
    to: '2026-10-25T23:00:00.000Z',
  })
})

it('rejects skipped times and keeps a linked occurrence of a repeated hour', () => {
  expect(localInstant('2026-03-29T02:30', berlin)).toBeUndefined()
  const original = '2026-10-25T01:30:00.000Z'
  const input = localInput(new Date(original), berlin)
  expect(input).toBe('2026-10-25T02:30:00.000')
  expect(localInstant(input, berlin, original)?.toISOString()).toBe(original)
  expect(localInstant(input, berlin)?.toISOString()).toBe(
    '2026-10-25T00:30:00.000Z',
  )
})
