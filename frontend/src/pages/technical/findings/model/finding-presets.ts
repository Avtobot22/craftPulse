import { isUnavailableError, loadComponentOverview } from '@/shared/api'
import type { ApiClient, FindingListParams } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import type { TeamReportScope } from '@/shared/config'
import { readFindingSearch, scopeFilterKeys } from './finding-search'

const keys = [
  ...scopeFilterKeys,
  'finding_kind',
  'state',
  'severity',
  'sort',
  'history_days',
  'open_only',
] as const

export function findingPresetFilters(params: FindingListParams) {
  if (params.producer || params.rule_id)
    return 'Снимите отбор по правилу, чтобы сохранить набор.'
  const filters = new URLSearchParams()
  for (const key of keys) {
    if (params[key] !== undefined) filters.set(key, String(params[key]))
  }
  return filters
}

export async function validateFindingPreset(
  api: ApiClient,
  current: CurrentUser & TeamReportScope,
  filters: URLSearchParams,
  signal: AbortSignal,
) {
  const params = readFindingSearch(filters)
  const canonical = findingPresetFilters(params)
  if (
    typeof canonical === 'string' ||
    canonical.size !== filters.size ||
    [...canonical].some(([name, value]) => filters.get(name) !== value)
  ) {
    return 'Одно из значений набора больше недоступно.'
  }

  const {
    project_id: project,
    service_id: service,
    component_id: component,
  } = params
  const projects = current.team ? current.projects : current.areas.projects
  if (project && !projects.some(({ id }) => id === project))
    return 'Проект из набора больше недоступен в этой области.'
  if (service && !current.areas.services.some(({ id }) => id === service))
    return 'Сервис из набора больше недоступен.'
  if (!component) return undefined

  try {
    const { component: available } = await loadComponentOverview(
      api,
      component,
      signal,
    )
    if (
      available.id !== component ||
      available.status === 'rejected' ||
      (service && available.service_id !== service)
    ) {
      return 'Компонент из набора больше недоступен в этой области.'
    }
  } catch (error) {
    if (isUnavailableError(error))
      return 'Компонент из набора больше недоступен.'
    throw error
  }
  return undefined
}
