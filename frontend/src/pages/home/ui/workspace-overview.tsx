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
import { useRef, useState } from 'react'
import { generatePath, Link } from 'react-router'
import type { To } from 'react-router'
import type { Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import './workspace-overview.css'

const directories = [
  { key: 'teams', title: 'Команды', icon: Persons },
  { key: 'projects', title: 'Проекты', icon: Folder },
  { key: 'services', title: 'Сервисы', icon: Server },
] as const

type Directory = (typeof directories)[number]['key']

interface OverviewProps {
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
  const activeAreas = {
    teams: current.areas.teams.filter((area) => area.status === 'active'),
    projects: current.areas.projects.filter((area) => area.status === 'active'),
    services: current.areas.services.filter((area) => area.status === 'active'),
  }
  const preferred = service
    ? 'services'
    : team || project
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
            : team
              ? 'Проекты команды, задачи и отчёты в выбранной области.'
              : 'Команды, проекты и сервисы, к которым у вас есть доступ.'}
        </p>
      </div>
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
