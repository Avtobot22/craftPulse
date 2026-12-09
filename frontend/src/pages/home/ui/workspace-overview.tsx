import { ArrowRight, Folder, Persons, Server } from '@gravity-ui/icons'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import type { To } from 'react-router'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { operationsLink } from '../model/operations'
import {
  isOverviewRole,
  overviewRoles,
  sectionIds,
} from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'
import type {
  CustomPreset,
  OverviewPresetId,
} from '../model/workspace-preferences'
import { OverviewPresetPicker } from './overview-presets'
import { TaskFlow, QualityChecks } from './operational-review'
import { ProjectActivity } from './project-activity'
import './workspace-overview.css'
import { ProjectPortfolio, WorkDistribution } from './work-distribution'
import { ProjectDocuments } from './project-documents'
import { TaskDelivery } from './task-delivery'
import { TestHistoryPanel } from './test-history'
import { ProjectCITime } from './project-ci-time'
import { TaskAging } from './task-aging'
import { ProjectCodeComplexity } from './project-code-complexity'
import { ProjectEpics } from './project-epics'
import { ProjectFindingRules } from './project-finding-rules'
import { ReviewAttention } from './review-attention'
import './operations.css'

const ProjectPlanning = lazy(async () => ({
  default: (await import('@/features/project-planning')).ProjectPlanning,
}))

const directories = [
  { key: 'teams', title: 'Команды', icon: Persons },
  { key: 'projects', title: 'Проекты', icon: Folder },
  { key: 'services', title: 'Сервисы', icon: Server },
] as const

type Directory = (typeof directories)[number]['key']

interface OverviewProps {
  api: ApiClient
  current: CurrentUser
  preset: OverviewPresetId
  customPreset: CustomPreset | null
  onPreset: (preset: OverviewPresetId) => boolean
  onSavePreset: (preset: CustomPreset) => boolean
  team: Team | undefined
  project: Team | undefined
  service: Team | undefined
  teams: Team[] | undefined
  projects: Team[] | undefined
  report: To | undefined
  onTeam: (id: string) => void
  onProject: (id: string) => void
  onService: (id: string) => void
}

export function WorkspaceOverview({
  api,
  current,
  preset,
  customPreset,
  onPreset,
  onSavePreset,
  team,
  project,
  service,
  teams,
  projects,
  report,
  onTeam,
  onProject,
  onService,
}: OverviewProps) {
  const location = useLocation()
  const testScope = service
    ? { kind: 'service' as const, id: service.id }
    : project
      ? { kind: 'project' as const, id: project.id }
      : team
        ? { kind: 'team' as const, id: team.id }
        : undefined
  const canTasks = current.actions.includes('tasks.read')
  const canCI = current.actions.includes('ci.read')
  const canMR = current.actions.includes('mr.read')
  const canFindings = current.actions.includes('findings.read')
  const canDocs = current.actions.includes('docs.read')
  const activeAreas = {
    teams: current.areas.teams.filter((area) => area.status === 'active'),
    projects: current.areas.projects.filter((area) => area.status === 'active'),
    services: current.areas.services.filter((area) => area.status === 'active'),
  }
  const hasPortfolio =
    !project && !team && !service && canTasks && activeAreas.projects.length > 0
  const hasTaskFlow = Boolean(team && report)
  const hasTaskPanels = Boolean((project ?? team) && canTasks)
  const hasReview = Boolean(project && canMR)
  const hasTestHistory = canCI && Boolean(testScope)
  const hasQualityChecks = Boolean(project && canFindings)
  const hasProjectDocs = Boolean(project && canDocs)
  const capabilities = {
    flow: hasPortfolio || hasTaskFlow || hasTaskPanels,
    delivery: hasReview || hasTestHistory,
    quality: hasQualityChecks,
    docs: hasProjectDocs || hasQualityChecks,
  } satisfies Record<SectionId, boolean>
  const available = sectionIds.filter((id) => capabilities[id])
  const requested: readonly SectionId[] = isOverviewRole(preset)
    ? overviewRoles[preset].sections
    : preset === 'custom'
      ? (customPreset?.sections ?? [])
      : available
  const allowed = available.filter((section) => requested.includes(section))
  const activePreset = allowed.length ? preset : 'original'
  const visible = activePreset === 'original' ? available : allowed
  const allows = (id: SectionId) => visible.includes(id)
  const sections = [
    {
      id: 'project-brief',
      label: 'Рабочая сводка',
      visible: canMR || canCI || canFindings || canTasks,
      categories: ['flow', 'delivery', 'quality'],
    },
    {
      id: 'project-activity',
      label: canCI ? 'Активность и сборки' : 'Активность',
      visible: canTasks,
      categories: ['flow'],
    },
    {
      id: 'project-decisions',
      label: 'Очередь решений',
      visible: canTasks,
      categories: ['flow'],
    },
    {
      id: 'test-history',
      label: 'Тесты и покрытие',
      visible: canCI,
      categories: ['delivery'],
    },
    {
      id: 'project-epics',
      label: 'Эпики',
      visible: canTasks,
      categories: ['flow'],
    },
    {
      id: 'project-task-aging',
      label: 'Возраст задач',
      visible: canTasks,
      categories: ['flow'],
    },
    {
      id: 'project-code',
      label: 'Сложность кода',
      visible: canCI && canFindings,
      categories: ['quality'],
    },
    {
      id: 'project-documents-title',
      label: 'Документация',
      visible: canDocs,
      categories: ['docs'],
    },
  ] satisfies {
    id: string
    label: string
    visible: boolean
    categories: SectionId[]
  }[]
  const permittedSections = sections.filter((section) => section.visible)
  const selectedSection =
    project &&
    permittedSections.find(({ id }) => location.hash === '#' + id)?.id
  const show = (id: string, category: SectionId) =>
    selectedSection ? selectedSection === id : allows(category)
  useEffect(() => {
    if (!selectedSection) return
    const frame = requestAnimationFrame(() => {
      const section = document.getElementById(selectedSection)
      if (section)
        window.scrollTo({
          top: window.scrollY + section.getBoundingClientRect().top - 16,
        })
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [selectedSection, project?.id])
  const preferred = service
    ? 'services'
    : team || project || activeAreas.projects.length
      ? 'projects'
      : (directories.find(({ key }) => activeAreas[key].length > 0)?.key ??
        'teams')
  const [picked, setPicked] = useState<Directory>()
  const directory = picked ?? preferred
  const items =
    directory === 'teams'
      ? teams
      : directory === 'projects'
        ? team
          ? projects
          : activeAreas.projects
        : activeAreas.services
  const link = operationsLink(project?.id, team?.id)
  const selected =
    directory === 'teams' ? team : directory === 'projects' ? project : service
  const category =
    directories.find(({ key }) => key === directory) ?? directories[0]
  const open =
    directory === 'teams'
      ? onTeam
      : directory === 'projects'
        ? onProject
        : onService
  const showPortfolio = hasPortfolio && allows('flow')

  return (
    <section className="cp-overview">
      <header className="cp-overview__heading">
        <h1>Обзор</h1>
        <span>
          {project?.name ??
            service?.name ??
            team?.name ??
            current.organization.name}
        </span>
      </header>
      {available.length > 0 && !selectedSection && (
        <OverviewPresetPicker
          preset={activePreset}
          available={available}
          sections={visible}
          custom={customPreset}
          onSelect={onPreset}
          onSave={onSavePreset}
        />
      )}
      {showPortfolio && (
        <ProjectPortfolio api={api} projects={activeAreas.projects} />
      )}
      {project &&
        permittedSections.some(
          ({ id, categories }) =>
            id === selectedSection || categories.some(allows),
        ) && (
          <nav className="cp-project-sections" aria-label="Графики проекта">
            <Link
              to={{
                pathname: location.pathname,
                search: location.search,
                hash: '',
              }}
              aria-current={!selectedSection ? 'page' : undefined}
            >
              {activePreset === 'original' ? 'Все графики' : 'Обзор по пресету'}
            </Link>
            {canTasks && (allows('flow') || selectedSection) && (
              <Link
                to={{
                  pathname: routePaths.projectTimeline,
                  search: new URLSearchParams({
                    project_id: project.id,
                    daily: 'true',
                    ...(team ? { team_id: team.id } : {}),
                  }).toString(),
                }}
              >
                Что обсудить на дейли
              </Link>
            )}
            {permittedSections
              .filter(
                ({ id, categories }) =>
                  id === selectedSection || categories.some(allows),
              )
              .map(({ id, label }) => (
                <Link
                  key={id}
                  to={{
                    pathname: location.pathname,
                    search: location.search,
                    hash: '#' + id,
                  }}
                  aria-current={selectedSection === id ? 'page' : undefined}
                >
                  {label}
                </Link>
              ))}
          </nav>
        )}
      {(project ?? team) &&
        (Boolean(selectedSection) || visible.length > 0) && (
          <div className="cp-ops">
            {project && selectedSection === 'project-decisions' && (
              <div className="cp-ops__wide" id="project-decisions">
                <Suspense
                  fallback={<p role="status">Загружаем решения проекта…</p>}
                >
                  <ProjectPlanning
                    api={api}
                    projectId={project.id}
                    mode="decisions"
                  />
                </Suspense>
              </div>
            )}
            {project && selectedSection === 'project-brief' && (
              <div className="cp-ops__wide cp-project-brief" id="project-brief">
                <h2>Рабочая сводка проекта</h2>
                {canTasks && (
                  <div id="project-task-delivery">
                    <TaskDelivery
                      api={api}
                      project={project.id}
                      team={team?.id}
                    />
                  </div>
                )}
                {canMR && (
                  <ReviewAttention api={api} project={project.id} link={link} />
                )}
                {canCI && (
                  <ProjectCITime
                    key={project.id}
                    api={api}
                    project={project.id}
                    link={link}
                  />
                )}
                {canFindings && (
                  <ProjectFindingRules
                    api={api}
                    project={project.id}
                    team={team?.id}
                  />
                )}
              </div>
            )}
            {!selectedSection && allows('flow') && team && report && (
              <TaskFlow
                api={api}
                team={team.id}
                project={project?.id}
                link={link}
              />
            )}
            {project && canTasks && show('project-activity', 'flow') && (
              <ProjectActivity
                key={project.id + '-activity'}
                api={api}
                project={project.id}
                link={link}
                canReadCI={canCI}
                actions={current.actions}
              />
            )}
            {!selectedSection && allows('delivery') && project && canMR && (
              <ReviewAttention api={api} project={project.id} link={link} />
            )}
            {project && canTasks && show('project-epics', 'flow') && (
              <ProjectEpics
                key={project.id + '-epics'}
                api={api}
                project={project.id}
                link={link}
              />
            )}
            {canTasks &&
              ((!project && allows('flow')) ||
                selectedSection === 'project-task-aging') && (
                <div className="cp-ops__wide" id="project-task-aging">
                  <TaskAging
                    key={project?.id ?? team?.id}
                    api={api}
                    project={project?.id}
                    team={team?.id}
                  />
                  <Link
                    to={link(routePaths.taskList, {
                      over_target: 'true',
                      sort: '-age',
                    })}
                  >
                    Задачи за целевым сроком
                  </Link>
                </div>
              )}
            {!selectedSection && allows('flow') && canTasks && (
              <WorkDistribution
                api={api}
                project={project?.id}
                team={team?.id}
                link={link}
              />
            )}
            {project &&
              show('project-code', 'quality') &&
              current.actions.includes('ci.read') &&
              current.actions.includes('findings.read') && (
                <section id="project-code" className="cp-ops__wide">
                  <ProjectCodeComplexity
                    key={project.id}
                    api={api}
                    project={project.id}
                  />
                </section>
              )}
            {!selectedSection &&
              project &&
              canFindings &&
              (['code', 'docs'] as const)
                .filter((kind) =>
                  kind === 'code' ? allows('quality') : allows('docs'),
                )
                .map((kind) => (
                  <QualityChecks
                    key={kind}
                    api={api}
                    kind={kind}
                    project={project.id}
                    link={link}
                    docs={canDocs}
                  />
                ))}
            {project && show('project-documents-title', 'docs') && canDocs && (
              <ProjectDocuments api={api} project={project.id} />
            )}
          </div>
        )}
      {canCI && show('test-history', 'delivery') && testScope && (
        <TestHistoryPanel
          api={api}
          canMR={canMR}
          canTasks={canTasks}
          {...testScope}
        />
      )}
      {!project && !showPortfolio && (
        <div className="cp-overview">
          <div
            className="cp-overview__counts"
            role="group"
            aria-label="Доступные области организации"
          >
            {directories.map(({ key, title, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === directory}
                aria-controls="overview-directory"
                onClick={() => {
                  setPicked(key)
                }}
              >
                <Icon aria-hidden="true" />
                <span>{title}</span>
                <strong>
                  {activeAreas[key].length.toLocaleString('ru-RU')}
                </strong>
              </button>
            ))}
          </div>
          <div className="cp-overview__panel" id="overview-directory">
            <h2 tabIndex={-1}>
              {directory === 'projects' && team
                ? 'Проекты команды'
                : category.title}
            </h2>
            {items?.length ? (
              <ul>
                {items.map(({ id, name }) => (
                  <li key={id}>
                    <button
                      type="button"
                      aria-pressed={selected?.id === id}
                      onClick={() => {
                        open(id)
                        setPicked(undefined)
                      }}
                    >
                      <span className="cp-overview__tile">
                        <category.icon aria-hidden="true" />
                      </span>
                      <span>{name}</span>
                      <ArrowRight aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cp-overview__empty">
                {items === undefined
                  ? 'Список пока недоступен.'
                  : directory === 'projects' && team
                    ? 'У команды пока нет доступных проектов.'
                    : 'В этой категории пока нет доступных областей.'}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
