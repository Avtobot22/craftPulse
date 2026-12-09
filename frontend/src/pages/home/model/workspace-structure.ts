import { useQueries } from '@tanstack/react-query'
import type { To } from 'react-router'
import { allTeamProjects, listBaselines } from '@/shared/api'
import type { ApiClient, Team } from '@/shared/api'
import type { useScope } from './use-scope'

export interface WorkspaceStructureContext {
  scope: ReturnType<typeof useScope>
  service: Team | undefined
  serviceChoices: Team[]
  storageKey: string
  overview: To
  onArea: (team: string, project?: string) => void
  onService: (service: string) => void
}

export function useStructureLinks(
  api: ApiClient,
  identity: string,
  teams: Team[],
  projects: Team[],
  services: Team[],
  canReadCatalog: boolean,
) {
  const teamProjects = useQueries({
    queries: teams.map(({ id }) => ({
      ...allTeamProjects(api, identity, id),
      refetchOnMount: 'always' as const,
    })),
  })
  const catalogs = useQueries({
    queries: (canReadCatalog ? projects : []).map(({ id }) => ({
      ...listBaselines(api, id),
      refetchOnMount: 'always' as const,
    })),
  })
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  const teamsByProject = new Map<string, Team[]>()
  const teamRows = teams.map((team, index) => {
    const query = teamProjects[index]
    const linked: Team[] = []
    if (query?.isSuccess && query.isFetchedAfterMount) {
      for (const { id } of query.data) {
        const project = projectsById.get(id)
        if (!project) continue
        linked.push(project)
        const owners = teamsByProject.get(id) ?? []
        owners.push(team)
        teamsByProject.set(id, owners)
      }
    }
    return { team, projects: linked }
  })

  const servicesById = new Map(services.map((service) => [service.id, service]))
  const serviceRows = services.map((service) => ({
    service,
    projects: new Map<string, Team>(),
    teams: new Map<string, Team>(),
    components: new Map<string, { id: string; name: string; project: Team }>(),
  }))
  const rowsByService = new Map(serviceRows.map((row) => [row.service.id, row]))
  const projectRows = projects.map((project, index) => {
    const query = catalogs[index]
    const linked = new Map<string, Team>()
    if (query?.isSuccess && query.isFetchedAfterMount) {
      for (const { id, service_id, path_prefix } of query.data.components ??
        []) {
        const service = servicesById.get(service_id)
        const row = rowsByService.get(service_id)
        if (!service || !row) continue
        linked.set(service.id, service)
        row.projects.set(project.id, project)
        for (const team of teamsByProject.get(project.id) ?? []) {
          row.teams.set(team.id, team)
        }
        if (!row.components.has(id)) {
          row.components.set(id, {
            id,
            name: path_prefix || 'Весь репозиторий',
            project,
          })
        }
      }
    }
    return { project, services: Array.from(linked.values()) }
  })

  const queries = [...teamProjects, ...catalogs]
  const failed = queries.filter((query) => query.isError)
  return {
    teamRows,
    projectRows,
    serviceRows,
    pending: queries.some(
      (query) => !query.isError && !query.isFetchedAfterMount,
    ),
    failed: failed.length > 0,
    retry: () => {
      for (const query of failed) void query.refetch()
    },
  }
}
