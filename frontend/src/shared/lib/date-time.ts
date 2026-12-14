const dateTime =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u

export function isDateTime(value: string) {
  return dateTime.test(value) && Number.isFinite(Date.parse(value))
}

export function isUtcTimeZone(zone: string) {
  return zone === 'UTC' || zone === 'Etc/UTC'
}

export function isDisplayTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: value })
    return true
  } catch {
    return false
  }
}
