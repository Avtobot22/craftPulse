import { createContext } from 'react'

export const DisplayTimeFormatter = createContext<Intl.DateTimeFormat | null>(
  null,
)

export function createDisplayTimeFormatter(timeZone: string) {
  if (timeZone === 'source') return null

  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'shortOffset',
    hourCycle: 'h23',
  })
}
