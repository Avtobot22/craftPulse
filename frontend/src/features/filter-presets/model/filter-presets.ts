export type FilterPage = 'tasks' | 'findings'

export interface FilterPreset {
  name: string
  page: FilterPage
  organizationId: string
  teamId: string
  projectId: string
  filters: string
}

function isPreset(raw: unknown): raw is FilterPreset {
  return (
    !!raw &&
    typeof raw === 'object' &&
    'page' in raw &&
    (raw.page === 'tasks' || raw.page === 'findings') &&
    'name' in raw &&
    typeof raw.name === 'string' &&
    raw.name.trim().length > 0 &&
    raw.name.length <= 100 &&
    'organizationId' in raw &&
    typeof raw.organizationId === 'string' &&
    'teamId' in raw &&
    typeof raw.teamId === 'string' &&
    'projectId' in raw &&
    typeof raw.projectId === 'string' &&
    'filters' in raw &&
    typeof raw.filters === 'string'
  )
}

export function readPresets(key: string): FilterPreset[] {
  const serialized = localStorage.getItem(key)
  if (serialized === null) return []
  const raw: unknown = JSON.parse(serialized)
  if (!Array.isArray(raw)) throw new Error('Invalid filter presets')
  return raw.filter(isPreset)
}
