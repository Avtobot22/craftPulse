import {
  ArrowRight,
  BookOpen,
  ChartLine,
  CodePullRequest,
  Folder,
  Gear,
  Layers,
  Persons,
  Server,
  Shield,
  SquareListUl,
} from '@gravity-ui/icons'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { generatePath, Link, useLocation } from 'react-router'
import type { To } from 'react-router'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { operationsLink } from '../model/operations'
import { TaskFlow, TaskRisks, QualityChecks } from './operational-review'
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
  team: Team | undefined
  project: Team | undefined
  service: Team | undefined
  teams: Team[] | undefined
  projects: Team[] | undefined
  canSetUp: boolean
  report: To | undefined
  goTo: (path: string) => To
  onTeam: (id: string) => void
  onProject: (id: string) => void
  onService: (id: string) => void
}

export function WorkspaceOverview({
  api,
  current,
  team,
  project,
  service,
  teams,
  projects,
  canSetUp,
  report,
  goTo,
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
  const sections = [
    {
      id: 'project-brief',
      label: 'Рабочая сводка',
      visible: canMR || canCI || canFindings || canTasks,
    },
    {
      id: 'project-activity',
      label: canCI ? 'Активность и сборки' : 'Активность',
      visible: canTasks,
    },
    { id: 'project-decisions', label: 'Очередь решений', visible: canTasks },
    { id: 'test-history', label: 'Тесты и покрытие', visible: canCI },
    { id: 'project-epics', label: 'Эпики', visible: canTasks },
    { id: 'project-task-aging', label: 'Возраст задач', visible: canTasks },
    {
      id: 'project-code',
      label: 'Сложность кода',
      visible: canCI && canFindings,
    },
    { id: 'project-documents-title', label: 'Документация', visible: canDocs },
  ].filter((section) => section.visible)
  const selectedSection =
    project && sections.find(({ id }) => location.hash === '#' + id)?.id
  const show = (id: string) => !selectedSection || selectedSection === id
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
  const activeAreas = {
    teams: current.areas.teams.filter((area) => area.status === 'active'),
    projects: current.areas.projects.filter((area) => area.status === 'active'),
    services: current.areas.services.filter((area) => area.status === 'active'),
  }
  const preferred = service
    ? 'services'
    : team || project || activeAreas.projects.length
      ? 'projects'
      : (directories.find(({ key }) => activeAreas[key].length > 0)?.key ??
        'teams')
  const [picked, setPicked] = useState<Directory>()
  const directoryHeading = useRef<HTMLHeadingElement>(null)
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
  const actions = [
    {
      enabled: Boolean(report),
      to: report ?? goTo(routePaths.teamReport),
      icon: ChartLine,
      title: 'Открыть отчёт команды',
      description: 'Динамика работы и сроки поставки',
    },
    {
      enabled: current.actions.includes('tasks.read'),
      to: goTo(routePaths.taskList),
      icon: SquareListUl,
      title: 'Посмотреть задачи',
      description: 'Статусы, исполнители и история изменений',
    },
    {
      enabled: current.actions.includes('mr.read'),
      to: goTo(routePaths.mergeRequestQueue),
      icon: CodePullRequest,
      title: 'Открыть очередь MR',
      description: 'Ревью кода и результаты сборок',
    },
    {
      enabled: Boolean(service) && current.actions.includes('docs.read'),
      to: goTo(generatePath(routePaths.serviceDocuments)),
      icon: BookOpen,
      title: 'Открыть документацию сервиса',
      description: 'Материалы и источники выбранного сервиса',
    },
    {
      enabled: Boolean(service) && current.actions.includes('findings.read'),
      to: goTo(routePaths.findings),
      icon: Shield,
      title: 'Открыть находки сервиса',
      description: 'Проблемы качества и безопасности',
    },
    {
      enabled: canSetUp && !project,
      to: goTo(routePaths.organization),
      icon: Gear,
      title: 'Настроить команды и проекты',
      description: 'Структура организации и связи между областями',
    },
  ].filter((action) => action.enabled)

  return (
    <section className="cp-overview">
      <div className="cp-workspace-intro">
        <div className="cp-workspace-intro__context">
          <Layers aria-hidden="true" />
          {project?.name ??
            service?.name ??
            team?.name ??
            current.organization.name}
        </div>
        <h1>Обзор</h1>
        <p>
          {service
            ? 'Документация и инженерные проверки выбранного сервиса.'
            : project
              ? 'Движение задач, последние сборки и замечания по коду и документации.'
              : team
                ? 'Проекты команды, задачи и отчёты в выбранной области.'
                : 'Выберите проект, чтобы увидеть его активность, состояние задач и результаты проверок.'}
        </p>
      </div>
      {!project &&
        !team &&
        !service &&
        activeAreas.projects.length > 0 &&
        current.actions.includes('tasks.read') && (
          <ProjectPortfolio api={api} projects={activeAreas.projects} />
        )}
      {project && sections.length > 0 && (
        <nav className="cp-project-sections" aria-label="Графики проекта">
          <Link
            to={{
              pathname: location.pathname,
              search: location.search,
              hash: '',
            }}
            aria-current={!selectedSection ? 'page' : undefined}
          >
            Все графики
          </Link>
          {canTasks && (
            <>
              <Link to={goTo(routePaths.projectSprints)}>Спринты</Link>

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
            </>
          )}
          {sections.map(({ id, label }) => (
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
      {canCI && show('test-history') && testScope && (
        <TestHistoryPanel
          api={api}
          canMR={canMR}
          canTasks={canTasks}
          {...testScope}
        />
      )}
      {(project ?? team) && (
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
          {project && canTasks && show('project-epics') && (
            <ProjectEpics
              key={project.id}
              api={api}
              project={project.id}
              link={link}
            />
          )}
          {project && canTasks && show('project-activity') && (
            <ProjectActivity
              key={project.id}
              api={api}
              project={project.id}
              link={link}
              canReadCI={current.actions.includes('ci.read')}
            />
          )}
          {canTasks && show('project-task-aging') && (
            <div className="cp-ops__wide" id="project-task-aging">
              <TaskAging
                key={project?.id ?? team?.id}
                api={api}
                project={project?.id}
                team={team?.id}
              />
            </div>
          )}
          {!selectedSection && team && report && (
            <TaskFlow
              api={api}
              team={team.id}
              project={project?.id}
              link={link}
            />
          )}
          {!selectedSection && canTasks && (
            <TaskRisks
              api={api}
              project={project?.id}
              team={team?.id}
              link={link}
            />
          )}
          {!selectedSection && canTasks && (
            <WorkDistribution
              api={api}
              project={project?.id}
              team={team?.id}
              link={link}
            />
          )}
          {project &&
            show('project-code') &&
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
            current.actions.includes('findings.read') &&
            (['code', 'docs'] as const).map((kind) => (
              <QualityChecks
                key={kind}
                api={api}
                kind={kind}
                project={project.id}
                link={link}
                docs={current.actions.includes('docs.read')}
              />
            ))}
          {project && show('project-documents-title') && canDocs && (
            <ProjectDocuments api={api} project={project.id} />
          )}
        </div>
      )}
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
            <strong>{activeAreas[key].length.toLocaleString('ru-RU')}</strong>
          </button>
        ))}
      </div>
      <div className="cp-overview__columns">
        <div className="cp-overview__panel" id="overview-directory">
          <h2 ref={directoryHeading} tabIndex={-1}>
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
                      directoryHeading.current?.focus({ preventScroll: true })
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
        {actions.length > 0 && (
          <div className="cp-overview__panel cp-overview__actions">
            <h2>Быстрые переходы</h2>
            <ul>
              {actions.map(({ to, icon: Icon, title, description }) => (
                <li key={title}>
                  <Link to={to} aria-label={title}>
                    <span className="cp-overview__tile">
                      <Icon aria-hidden="true" />
                    </span>
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
