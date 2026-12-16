import { useVisualMode } from '@/shared/lib/visual-mode'
import {
  EmptyState,
  PageHeading,
  SectionNavigation,
  SectionTitle,
} from '@/shared/ui'
import { Button, Icon } from '@gravity-ui/uikit'
import { ArrowUp, ChartLine } from '@gravity-ui/icons'
import { lazy, Suspense, useEffect, useRef } from 'react'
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
  WorkspacePresetId,
} from '../model/workspace-preferences'
import { WorkspacePresetPicker } from './workspace-presets'
import { TaskFlow, QualityChecks } from './operational-review'
import { ProjectActivity } from './project-activity'
import './workspace-overview.css'
import { WorkDistribution } from './work-distribution'
import { ProjectDocuments } from './project-documents'
import { TaskDelivery } from './task-delivery'
import { TestHistoryPanel } from './test-history'
import { ProjectCITime } from './project-ci-time'
import { TaskAging } from './task-aging'
import { ProjectCodeComplexity } from './project-code-complexity'
import { ProjectEpics } from './project-epics'
import { ProjectFindingRules } from './project-finding-rules'
import { ReviewAttention } from './review-attention'
import VisualOverview from './visual-overview'
import './operations.css'

const ProjectPlanning = lazy(async () => ({
  default: (await import('@/features/project-planning')).ProjectPlanning,
}))

interface OverviewProps {
  api: ApiClient
  current: CurrentUser
  preset: WorkspacePresetId
  customPreset: CustomPreset | null
  onPreset: (preset: WorkspacePresetId) => boolean
  onSavePreset: (preset: CustomPreset) => boolean
  team: Team | undefined
  project: Team | undefined
  service: Team | undefined
  report: To | undefined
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
  report,
}: OverviewProps) {
  const location = useLocation()
  const visual = useVisualMode()
  const top = useRef<HTMLHeadingElement>(null)
  const details = useRef<HTMLHeadingElement>(null)
  function jumpTo(heading: HTMLHeadingElement | null) {
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: 'start' })
  }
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
  const hasTaskFlow = Boolean(team && report)
  const hasTaskPanels = Boolean((project ?? team) && canTasks)
  const hasReview = Boolean(project && canMR)
  const hasTestHistory = canCI && Boolean(testScope)
  const hasQualityChecks = Boolean(project && canFindings)
  const hasProjectDocs = Boolean(project && canDocs)
  const capabilities = {
    flow: hasTaskFlow || hasTaskPanels,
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
  const navigationSections = permittedSections.filter(
    ({ id, categories }) => id === selectedSection || categories.some(allows),
  )
  const overviewPath = { pathname: location.pathname, search: location.search }
  const show = (id: string, category: SectionId) =>
    selectedSection ? selectedSection === id : allows(category)
  useEffect(() => {
    if (!selectedSection) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(selectedSection)?.scrollIntoView()
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [selectedSection, project?.id])
  const link = operationsLink(project?.id, team?.id)
  const dashboard =
    visual && !!project && !selectedSection && visible.length > 0
  const showBrief =
    dashboard && permittedSections.some(({ id }) => id === 'project-brief')
  const navigation = project &&
    (dashboard || navigationSections.length > 0) && (
      <SectionNavigation
        label="Графики проекта"
        items={[
          {
            id: 'overview',
            label: dashboard
              ? 'К подробному обзору'
              : visual
                ? 'Дашборд'
                : activePreset === 'original'
                  ? 'Все графики'
                  : 'Обзор по пресету',
            ...(dashboard
              ? {
                  onSelect: () => {
                    jumpTo(details.current)
                  },
                }
              : { to: overviewPath, current: !selectedSection }),
          },
          ...(canTasks && (allows('flow') || selectedSection)
            ? [
                {
                  id: 'daily',
                  inspection: true,
                  label: 'Что обсудить на дейли',
                  to: {
                    pathname: routePaths.projectTimeline,
                    search: new URLSearchParams({
                      project_id: project.id,
                      daily: 'true',
                      ...(team ? { team_id: team.id } : {}),
                    }).toString(),
                  },
                },
              ]
            : []),
          ...navigationSections
            .filter(({ id }) => !showBrief || id !== 'project-brief')
            .map(({ id, label }) => ({
              id,
              label,
              to: { ...overviewPath, hash: '#' + id },
              current: selectedSection === id,
            })),
        ]}
      />
    )

  const picker = available.length > 0 && !selectedSection && (
    <WorkspacePresetPicker
      kind="overview"
      preset={activePreset}
      available={available}
      sections={visible}
      custom={customPreset}
      onSelect={onPreset}
      onSave={onSavePreset}
    />
  )

  return (
    <section className="cp-overview">
      <PageHeading
        headingRef={top}
        title="Обзор"
        icon={ChartLine}
        description={`${project?.name ?? service?.name ?? team?.name ?? current.organization.name}: задачи, ревью, сборки и качество кода.`}
        actions={
          <>
            {picker}
            {showBrief && (
              <Button
                view="action"
                size="xl"
                component={Link}
                role="link"
                to={{ ...overviewPath, hash: '#project-brief' }}
              >
                Открыть сводку
              </Button>
            )}
          </>
        }
        footer={navigation}
      />
      {!team && !project && !service && (
        <EmptyState
          reason="selection"
          description="Команду, проект или сервис можно выбрать справа вверху."
        />
      )}
      <Suspense fallback={<p role="status">Загружаем графики…</p>}>
        {dashboard && (
          <>
            <VisualOverview
              key={project.id + ':' + (team?.id ?? '')}
              api={api}
              project={project.id}
              team={team?.id}
              actions={current.actions}
              visible={visible}
            />
            <header className="pv-card pv-overview-details">
              <div className="pv-between">
                <SectionTitle tabIndex={-1} ref={details}>
                  Подробный обзор
                </SectionTitle>
                <Button
                  view="outlined"
                  size="m"
                  onClick={() => {
                    jumpTo(top.current)
                  }}
                >
                  <Icon data={ArrowUp} size={16} />
                  Дашборд
                </Button>
              </div>
            </header>
          </>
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
                <div
                  className="cp-ops__wide cp-project-brief"
                  id="project-brief"
                >
                  <SectionTitle>Рабочая сводка проекта</SectionTitle>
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
                    <ReviewAttention
                      api={api}
                      project={project.id}
                      link={link}
                    />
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
                  team={team?.id}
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
              {project &&
                show('project-documents-title', 'docs') &&
                canDocs && (
                  <ProjectDocuments
                    api={api}
                    project={project.id}
                    canReadTimeline={canTasks}
                  />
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
      </Suspense>
    </section>
  )
}
