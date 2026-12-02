export function workDuration(seconds: number) {
  const absolute = Math.abs(seconds)
  const sign = seconds < 0 ? '−' : ''
  const days = Math.floor(absolute / 86_400)
  const hours = Math.floor((absolute % 86_400) / 3_600)
  const minutes = Math.floor((absolute % 3_600) / 60)
  const remainder = Math.floor(absolute % 60)
  if (days)
    return `${sign}${String(days)} д${hours ? ` ${String(hours)} ч` : ''}`
  if (hours)
    return `${sign}${String(hours)} ч${minutes ? ` ${String(minutes)} мин` : ''}`
  if (minutes)
    return `${sign}${String(minutes)} мин${remainder ? ` ${String(remainder)} с` : ''}`
  if (absolute > 0 && remainder === 0) return `${sign}< 1 с`
  return `${sign}${String(remainder)} с`
}
