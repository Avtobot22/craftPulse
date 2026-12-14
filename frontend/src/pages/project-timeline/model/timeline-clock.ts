export type TimelineClock = Intl.DateTimeFormat | null

// The calendar input has no offset. Keep milliseconds when following a link.
export function localInput(date: Date, clock: TimelineClock) {
  const iso = date.toISOString()
  if (!clock) return iso.slice(0, -1)
  const parts = Object.fromEntries(
    clock.formatToParts(date).map(({ type, value }) => [type, value]),
  )
  return (
    [parts.year, parts.month, parts.day].join('-') +
    'T' +
    [parts.hour, parts.minute, parts.second].join(':') +
    iso.slice(19, -1)
  )
}

export const dayMs = 86_400_000

// Check both offsets around a transition. A skipped time has no match.
// For repeated times, keep the linked instant or use the first occurrence.
export function localInstant(
  value: string,
  clock: TimelineClock,
  original?: string,
) {
  const wall = Date.parse(value + 'Z')
  if (!Number.isFinite(wall)) return undefined
  const local = new Date(wall).toISOString().slice(0, -1)
  if (!clock) return new Date(wall)
  if (original && Number.isFinite(Date.parse(original))) {
    const linked = new Date(original)
    if (localInput(linked, clock) === local) return linked
  }
  for (const sample of [wall - dayMs, wall + dayMs]) {
    const offset =
      Date.parse(localInput(new Date(sample), clock) + 'Z') - sample
    const candidate = new Date(wall - offset)
    if (localInput(candidate, clock) === local) return candidate
  }
  return undefined
}
