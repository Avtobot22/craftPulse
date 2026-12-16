import { Folder, Persons, Server } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import type { ComponentProps, ReactNode } from 'react'
import { generatePath } from 'react-router'
import type { Team } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  DataTable,
  EmptyState,
  InspectionLink,
  SectionTitle,
} from '@/shared/ui'
import { StructureEditLink } from './structure-edit-link'
import { projectParam } from '../model/scope'
import type {
  useStructureLinks,
  WorkspaceStructureContext,
} from '../model/workspace-structure'

function areaName(area: Team) {
  return area.status === 'archived' ? `${area.name} (архив)` : area.name
}

function ScopeChoice({
  area,
  icon,
  selected,
  onSelect,
}: {
  area: Team
  icon?: ComponentProps<typeof Icon>['data']
  selected: boolean
  onSelect: () => void
}) {
  return (
    <Button
      className="cp-structure__choice"
      type="button"
      size="m"
      view="outlined"
      selected={selected}
      onClick={onSelect}
    >
      {icon && <Icon data={icon} size={16} />}
      <span>{areaName(area)}</span>
    </Button>
  )
}

function SectionTable({
  title,
  columns,
  children,
}: {
  title: string
  columns: string[]
  children: ReactNode
}) {
  return (
    <section className="cp-structure__group">
      <SectionTitle>{title}</SectionTitle>
      <DataTable label={title}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th scope="col" key={column}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </DataTable>
    </section>
  )
}

function Names({ areas }: { areas: Team[] | ReadonlyMap<string, Team> }) {
  const names = Array.from(areas.values(), areaName)
  return names.length ? names.join(', ') : '—'
}

export function WorkspaceStructureTables({
  links,
  search,
  selection: { scope, service, onArea, onService },
  canManage,
  canReadCatalog,
  canOpenComponents,
}: {
  links: ReturnType<typeof useStructureLinks>
  search: string
  selection: WorkspaceStructureContext
  canManage: boolean
  canReadCatalog: boolean
  canOpenComponents: boolean
}) {
  const term = search.trim().toLocaleLowerCase('ru')
  const matches = (name: string) => name.toLocaleLowerCase('ru').includes(term)
  const teams = links.teamRows.filter(
    ({ team, projects }) =>
      matches(team.name) || projects.some(({ name }) => matches(name)),
  )
  const projects = links.projectRows.filter(
    ({ project, services }) =>
      matches(project.name) || services.some(({ name }) => matches(name)),
  )
  const services = links.serviceRows.filter(
    (row) =>
      matches(row.service.name) ||
      [
        ...row.teams.values(),
        ...row.projects.values(),
        ...row.components.values(),
      ].some(({ name }) => matches(name)),
  )

  return (
    <>
      {links.pending && <p role="status">Загружаем связи…</p>}
      <div className="cp-structure__groups">
        {teams.length > 0 && (
          <SectionTable title="Команды" columns={['Команда', 'Проекты']}>
            {teams.map(({ team, projects }) => (
              <tr key={team.id}>
                <th scope="row">
                  <ScopeChoice
                    area={team}
                    icon={Persons}
                    selected={scope.team?.id === team.id}
                    onSelect={() => {
                      onArea(team.id)
                    }}
                  />
                  {canManage && (
                    <StructureEditLink
                      section="teams"
                      id={team.id}
                      name={team.name}
                    />
                  )}
                </th>
                <td>
                  {projects.length > 0 ? (
                    <div className="cp-structure__choices">
                      {projects.map((project) => (
                        <ScopeChoice
                          key={project.id}
                          area={project}
                          selected={
                            scope.team?.id === team.id &&
                            scope.project?.id === project.id
                          }
                          onSelect={() => {
                            onArea(team.id, project.id)
                          }}
                        />
                      ))}
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </SectionTable>
        )}
        {projects.length > 0 && (
          <SectionTable
            title="Проекты"
            columns={canReadCatalog ? ['Проект', 'Сервисы'] : ['Проект']}
          >
            {projects.map(({ project, services }) => (
              <tr key={project.id}>
                <th scope="row">
                  <ScopeChoice
                    area={project}
                    icon={Folder}
                    selected={scope.project?.id === project.id}
                    onSelect={() => {
                      onArea('', project.id)
                    }}
                  />
                  {canManage && (
                    <StructureEditLink
                      section="projects"
                      id={project.id}
                      name={project.name}
                    />
                  )}
                </th>
                {canReadCatalog && (
                  <td>
                    <Names areas={services} />
                  </td>
                )}
              </tr>
            ))}
          </SectionTable>
        )}
      </div>
      {services.length > 0 && (
        <SectionTable
          title="Сервисы"
          columns={
            canReadCatalog
              ? ['Сервис', 'Команды', 'Проекты', 'Компоненты']
              : ['Сервис']
          }
        >
          {services.map((row) => (
            <tr key={row.service.id}>
              <th scope="row">
                <ScopeChoice
                  area={row.service}
                  icon={Server}
                  selected={service?.id === row.service.id}
                  onSelect={() => {
                    onService(row.service.id)
                  }}
                />
                {canManage && (
                  <StructureEditLink
                    section="services"
                    id={row.service.id}
                    name={row.service.name}
                  />
                )}
              </th>
              {canReadCatalog && (
                <>
                  <td>
                    <Names areas={row.teams} />
                  </td>
                  <td>
                    <Names areas={row.projects} />
                  </td>
                  <td>
                    {row.components.size > 0 ? (
                      <ul className="cp-structure__components">
                        {Array.from(
                          row.components.values(),
                          ({ id, name, project }) => (
                            <li key={id}>
                              {canOpenComponents ? (
                                <InspectionLink
                                  id={'workspace-component-' + id}
                                  to={{
                                    pathname: generatePath(
                                      routePaths.componentOverview,
                                      { componentId: id },
                                    ),
                                    search: new URLSearchParams({
                                      [projectParam]: project.id,
                                    }).toString(),
                                  }}
                                >
                                  {name}
                                </InspectionLink>
                              ) : (
                                name
                              )}
                              {canManage && (
                                <StructureEditLink
                                  section="components"
                                  id={id}
                                  name={name}
                                />
                              )}
                            </li>
                          ),
                        )}
                      </ul>
                    ) : (
                      '—'
                    )}
                  </td>
                </>
              )}
            </tr>
          ))}
        </SectionTable>
      )}
      {!canReadCatalog && services.length > 0 && (
        <p className="cp-structure__note">
          Связи сервисов и компоненты доступны с правом просмотра CI.
        </p>
      )}
      {!links.pending &&
        teams.length + projects.length + services.length === 0 && (
          <EmptyState
            reason="filters"
            title="По вашему запросу ничего не найдено."
            description="Попробуйте другое название."
          />
        )}
    </>
  )
}
