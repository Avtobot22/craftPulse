import type { Path } from 'react-router'
export type ScopeLink = (
  pathname: string,
  filters?: Record<string, string>,
) => Pick<Path, 'pathname' | 'search'>

export function operationsLink(project?: string, team?: string): ScopeLink {
  return (pathname, filters = {}) => {
    const params = new URLSearchParams(filters)
    if (project) params.set('project_id', project)
    if (team) params.set('team_id', team)
    return { pathname, search: params.toString() }
  }
}

export const weekMs = 7 * 86400000
export function activityPeriod(weeks: number, today: string) {
  const day = new Date(today + 'T00:00:00Z')
  const monday = day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000
  return {
    from: new Date(monday - (weeks - 1) * weekMs).toISOString(),
    to: new Date(day.getTime() + 86400000).toISOString(),
  }
}
export const shortDate = (time: string) =>
  new Date(time).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
