import { useQuery } from '@tanstack/react-query'
import { allProjects, allTeamProjects, allTeams } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { outsideAreas, projectParam, readLastScope, teamParam } from './scope'

export function useScope(
  api: ApiClient,
  hasAreas: boolean,
  storageKey: string,
  params: URLSearchParams,
  restore: boolean,
  areas: CurrentUser['areas'],
  standalone: boolean,
  blocked: boolean,
  directory: boolean,
) {
  const remembered = restore ? readLastScope(storageKey) : null
  const requested =
    remembered && !outsideAreas(areas, remembered) ? remembered : params
  const requestedTeam = requested.get(teamParam) ?? ''
  const requestedProject = requested.get(projectParam) ?? ''

  const teams = useQuery({
    ...allTeams(api, storageKey),
    enabled: hasAreas && !blocked,
  })
  const teamChoices = teams.data?.filter(({ id }) =>
    areas.teams.some((area) => area.id === id),
  )
  const team =
    !blocked && hasAreas && teams.isSuccess
      ? teamChoices?.find(({ id }) => id === requestedTeam)
      : undefined
  const projects = useQuery({
    // The session already bounds the team IDs. Fetch both directories together,
    // but do not select a project until its team has also been confirmed.
    ...allTeamProjects(api, storageKey, requestedTeam),
    enabled:
      hasAreas &&
      !blocked &&
      areas.teams.some(({ id }) => id === requestedTeam),
  })
  const directoryProjects = useQuery({
    ...allProjects(api, storageKey),
    enabled: directory && areas.projects.length > 0,
  })
  const accessibleProjects = directoryProjects.isSuccess
    ? directoryProjects.data.filter(({ id }) =>
        areas.projects.some((area) => area.id === id),
      )
    : []
  const useTeamProjects = requestedTeam && (!directory || team)
  const projectChoices = useTeamProjects
    ? team && projects.isSuccess
      ? projects.data.filter(({ id }) =>
          areas.projects.some((area) => area.id === id),
        )
      : undefined
    : standalone || restore
      ? directory
        ? accessibleProjects
        : areas.projects
      : undefined
  const project = projectChoices?.find(({ id }) => id === requestedProject)
  const ready = directory
    ? (!requestedTeam || areas.teams.length === 0 || teams.isSuccess) &&
      (!requestedProject ||
        areas.projects.length === 0 ||
        (team ? projects.isSuccess : directoryProjects.isSuccess))
    : ((standalone || restore) && requestedTeam === '') ||
      !hasAreas ||
      (teams.isSuccess && (!team || projects.isSuccess))
  const invalid =
    ready &&
    ((requestedTeam !== '' && !team) || (requestedProject !== '' && !project))

  return {
    teams,
    teamChoices: teamChoices?.filter(
      (area) => directory || area.status === 'active' || area.id === team?.id,
    ),
    team,
    projects,
    project,
    projectChoices: projectChoices?.filter(
      (area) =>
        directory || area.status === 'active' || area.id === project?.id,
    ),
    directoryProjects,
    accessibleProjects,
    remembered,
    ready,
    invalid,
  }
}
