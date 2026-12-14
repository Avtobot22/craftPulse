import { VisualMode, useVisualChoice } from '@/shared/lib/visual-mode'
import './visual.css'
import { Bars, Layers } from '@gravity-ui/icons'
import { Box, Button, Icon, ThemeProvider } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  generatePath,
  matchPath,
  Navigate,
  useLocation,
  useNavigate,
  useMatches,
  useOutlet,
  useOutletContext,
} from 'react-router'
import { reportHistoryDepth } from '@/entities/metric'
import { isUnavailableError } from '@/shared/api'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser, SessionController } from '@/shared/auth'
import { layoutSizes, readTaskReturnFocus, routePaths } from '@/shared/config'
import type { ReportPointFocus, TeamReportScope } from '@/shared/config'
import {
  createDisplayTimeFormatter,
  DisplayTimeFormatter,
} from '@/shared/lib/display-time-zone'
import {
  setWorkspaceScrollTop,
  workspaceScrollId,
} from '@/shared/lib/workspace-scroll'
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnavailableRedirect,
} from '@/shared/ui'
import { organizationStructureVersion } from '../api/organization-structure'
import { adminDetailRoutes, adminNavigation } from '../model/admin-navigation'
import {
  changeScope,
  outsideAreas,
  projectParam,
  readLastScope,
  rememberScope,
  serviceParam,
  teamParam,
} from '../model/scope'
import {
  taskAnalysisSection,
  taskAnalysisSections,
} from '../model/task-analysis-navigation'
import {
  technicalNavigation,
  technicalRouteAction,
} from '../model/technical-navigation'
import { linkWithService, usesServiceScope } from '../model/service-scope'
import { useUnavailableReturn } from '../model/unavailable-return'
import { useScope } from '../model/use-scope'
import { workspaceTrail } from '../model/workspace-trail'
import type { NavigationGroup } from '../model/workspace-trail'
import {
  menuPresetForSections,
  useWorkspacePreferences,
} from '../model/workspace-preferences'
import type {
  WorkspacePreferences,
  WorkspacePresetId,
} from '../model/workspace-preferences'
import {
  navigationSection,
  overviewRoles,
  sectionIds,
} from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'
import type { WorkspaceStructureContext } from '../model/workspace-structure'
import { WorkspaceAppearance } from './workspace-appearance'
import {
  WorkspaceOnboarding,
  WorkspaceOnboardingOffer,
} from './workspace-onboarding'
import { WorkspaceBreadcrumbs } from './workspace-breadcrumbs'
import { WorkspacePanel } from './workspace-panel'
import { WorkspaceScope } from './workspace-scope'
import { WorkspaceSidebar } from './workspace-sidebar'
import { WorkspaceOverview } from './workspace-overview'
import './workspace-shell.css'
import './workspace-preferences.css'

const report = {
  path: routePaths.teamReport,
  action: 'report.read',
  label: 'Отчёт команды',
}

const reportPaths = [
  report.path,
  routePaths.metricPassport,
  routePaths.metricCohort,
  routePaths.savedView,
  routePaths.savedViews,
]

const findingFilters = [
  'org_slug',
  'finding_kind',
  'state',
  'severity',
  'sort',
  'limit',
]
const receiptFilters = ['channel', 'status', 'connection_id', 'limit']

const settings = [
  {
    path: routePaths.sourceLinks,
    action: 'profile.manage',
    label: 'Личный доступ к источникам',
  },
  {
    path: routePaths.users,
    action: 'users.manage',
    label: 'Пользователи и роли',
  },
  {
    path: routePaths.workflowSettings,
    action: 'process.manage',
    label: 'Настройки процесса',
  },
  {
    path: routePaths.targetSettings,
    action: 'process.manage',
    label: 'Целевые сроки',
  },
  ...adminNavigation,
  {
    path: routePaths.installation,
    action: 'installation.read',
    label: 'Диагностика установки',
  },
]

const settingRoutes = [
  ...settings,
  ...adminDetailRoutes,
  {
    path: routePaths.organization,
    action: 'org.manage',
    label: 'Настройка структуры',
  },
]

const views = [
  { value: 'overview', label: 'Обзор', action: 'report.read' },
  { value: 'tasks', label: 'Задачи и история', action: 'tasks.read' },
  { value: 'delivery', label: 'MR и CI', action: 'mr.read' },
  { value: 'security', label: 'Код и безопасность', action: 'findings.read' },
  { value: 'docs', label: 'Документация', action: 'docs.read' },
]

export function HomePage(props: {
  api: ApiClient
  session: SessionController
}) {
  const { user, organization } = useOutletContext<CurrentUser>()
  const key =
    'craftpulse.workspace-preferences.' +
    JSON.stringify([user.id, organization.id])
  return <Workspace key={key} preferenceKey={key} {...props} />
}

function Workspace({
  preferenceKey,
  api,
  session,
}: {
  preferenceKey: string
  api: ApiClient
  session: SessionController
}) {
  const personal = useWorkspacePreferences(preferenceKey)
  const { theme, timeZone } = personal.preferences
  const formatter = useMemo(
    () => createDisplayTimeFormatter(timeZone),
    [timeZone],
  )
  return (
    <ThemeProvider theme={theme}>
      <DisplayTimeFormatter.Provider value={formatter}>
        <WorkspaceContent api={api} session={session} personal={personal} />
      </DisplayTimeFormatter.Provider>
    </ThemeProvider>
  )
}

function WorkspaceContent({
  api,
  session,
  personal: { preferences, updatePreferences },
}: {
  api: ApiClient
  session: SessionController
  personal: ReturnType<typeof useWorkspacePreferences>
}) {
  const current = useOutletContext<CurrentUser>()
  const location = useLocation()
  const navigate = useNavigate()
  const [personalDialog, setPersonalDialog] = useState<
    'settings' | 'onboarding'
  >()
  const [showAll, setShowAll] = useState(false)
  const [reportFocus, setReportFocus] = useState<ReportPointFocus>()
  const previousPath = useRef(location.pathname)
  const [sidebarCompact, setSidebarCompact] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [logout, setLogout] = useState<'idle' | 'pending' | 'failed'>('idle')
  const hasAreas = Object.values(current.areas).some(
    (areas) => areas.length > 0,
  )
  const storageKey = `craftpulse.scope.${current.organization.id}.${current.user.id}`
  const isUnavailable = location.pathname === routePaths.unavailable
  const isStructure =
    matchPath(routePaths.workspaceStructure, location.pathname) !== null
  const params = new URLSearchParams(isUnavailable ? '' : location.search)
  let removedScope = false
  if (isStructure) {
    for (const [param, areas] of [
      [teamParam, current.areas.teams],
      [projectParam, current.areas.projects],
      [serviceParam, current.areas.services],
    ] as const) {
      if (
        params
          .getAll(param)
          .some((id) => !areas.some((area) => area.id === id.toLowerCase()))
      ) {
        params.delete(param)
        removedScope = true
      }
    }
  }
  const routeParams = useMatches().at(-1)?.params
  const projectId = routeParams?.projectId
  const usesService = usesServiceScope(location.pathname)
  const serviceId = usesService
    ? (routeParams?.serviceId ?? params.get(serviceParam))?.toLowerCase()
    : undefined
  const service = current.areas.services.find(({ id }) => id === serviceId)
  const serviceChoices = current.areas.services.filter(
    (area) => isStructure || area.status === 'active' || area.id === serviceId,
  )
  const docsIndex = generatePath(routePaths.serviceDocuments)

  const serviceDenied = Boolean(serviceId && !service)
  const areaDenied =
    outsideAreas(current.areas, params, projectId) || serviceDenied
  const isHome = location.pathname === routePaths.home
  const isWelcome = location.pathname === routePaths.welcome
  const isDefaultStart = isHome && !location.search && !location.hash
  const canSetUp =
    current.roles.some(({ role }) => role === 'administrator') &&
    current.actions.includes('org.manage')
  const checkSetup = canSetUp && (isDefaultStart || isWelcome)
  const structure = useQuery({
    ...organizationStructureVersion(api, current.organization.id),
    enabled: checkSetup,
  })
  const checkingSetup =
    checkSetup &&
    (structure.isPending || (structure.isSuccess && structure.isFetching))
  const setupError = checkSetup && structure.isError
  const needsSetup = checkSetup && structure.isSuccess && structure.data === 0
  const state: unknown = location.state
  const skipScopeRestore =
    state && typeof state === 'object' && 'skipScopeRestore' in state
  const restore =
    isDefaultStart &&
    hasAreas &&
    !checkingSetup &&
    !setupError &&
    !needsSetup &&
    !skipScopeRestore
  const isTaskDetail =
    matchPath(routePaths.taskDetail, location.pathname) !== null
  const analysisSection = taskAnalysisSection(location.pathname)
  const technicalAction = technicalRouteAction(location.pathname)
  const isFindingsList = location.pathname === routePaths.findings
  const isReceiptJournal = location.pathname === routePaths.receiptJournal
  const technicalLinks = hasAreas
    ? technicalNavigation.filter(({ action }) =>
        current.actions.includes(action),
      )
    : []
  const selection = new URLSearchParams(params)
  if (projectId) selection.set(projectParam, projectId)
  const scope = useScope(
    api,
    hasAreas,
    storageKey,
    selection,
    restore,
    current.areas,
    isHome ||
      isStructure ||
      isReceiptJournal ||
      Boolean(analysisSection ?? technicalAction),
    areaDenied || isUnavailable,
    isStructure,
  )
  const visual = useVisualChoice(
    'craftpulse.visual.' + current.organization.id + '.' + current.user.id,
    (isHome && Boolean(scope.project)) ||
      (location.pathname === routePaths.taskList &&
        location.hash === '#kanban'),
  )
  const active = settingRoutes.find(
    ({ path }) =>
      matchPath(path, location.pathname) ??
      (path === routePaths.users &&
        matchPath(path + '/:userId', location.pathname)),
  )
  const selectedTeamId = scope.team?.id
  const ownsProcess =
    selectedTeamId !== undefined &&
    current.roles.some(
      ({ role, team_id }) =>
        role === 'process_owner' && team_id === selectedTeamId,
    )
  const canOpenSetting = ({ path, action }: { path: string; action: string }) =>
    (current.actions.includes(action) ||
      (path === routePaths.syncStatus &&
        current.actions.includes('sync.read'))) &&
    (action !== 'process.manage' || ownsProcess)
  const allowed = settings.filter(canOpenSetting)
  const parentPath = adminDetailRoutes.find(
    ({ path }) => path === active?.path,
  )?.parent
  const parentSetting = allowed.find(({ path }) => path === parentPath)
  const currentSetting = active && canOpenSetting(active) ? active : undefined
  const isProcessSetting = active?.action === 'process.manage'
  const isReport = reportPaths.some((path) =>
    matchPath(path, location.pathname),
  )
  const canReadReport = current.actions.includes(report.action)
  const canManageProcess =
    isProcessSetting && current.actions.includes('process.manage')
  const canReadAnalysis =
    analysisSection !== undefined &&
    current.actions.includes(analysisSection.action)
  const hasProjectParam = Boolean(params.get(projectParam))
  const hasTeamParam = Boolean(params.get(teamParam))
  const checkingTeam =
    ((isHome && hasTeamParam) ||
      (isReport
        ? canReadReport
        : canManageProcess || (canReadAnalysis && hasTeamParam))) &&
    hasAreas &&
    (hasTeamParam || hasProjectParam) &&
    !scope.teams.isSuccess
  const checkingProject =
    (isHome ||
      (isReport
        ? canReadReport
        : canReadAnalysis || currentSetting?.action === 'process.manage')) &&
    hasProjectParam &&
    Boolean(scope.team) &&
    !scope.projects.isSuccess
  const checkingTechnicalScope =
    !isStructure &&
    usesService &&
    hasTeamParam &&
    (!scope.teams.isSuccess ||
      (hasProjectParam && Boolean(scope.team) && !scope.projects.isSuccess))
  const checkingScope =
    checkingTeam || checkingProject || checkingTechnicalScope
  const availableViews = views.filter(({ action }) =>
    current.actions.includes(action),
  )
  const analysisNavigation = hasAreas
    ? taskAnalysisSections.filter(({ action }) =>
        current.actions.includes(action),
      )
    : []
  const forbidden =
    (isWelcome && !canSetUp) ||
    Boolean(active && !currentSetting) ||
    (isReport && !canReadReport) ||
    (technicalAction !== undefined &&
      !current.actions.includes(technicalAction)) ||
    Boolean(analysisSection && !canReadAnalysis)
  const scopeFailure = [scope.teams.error, scope.projects.error].find(
    isUnavailableError,
  )
  const missing = areaDenied || (!restore && scope.invalid)
  const noArea =
    !hasAreas && !currentSetting && !isWelcome && !isUnavailable && !isStructure
  const unavailableReturn = useUnavailableReturn(
    current,
    storageKey,
    location,
    !removedScope &&
      !missing &&
      !forbidden &&
      !noArea &&
      !checkingScope &&
      !scopeFailure,
  )
  const lastScope = readLastScope(storageKey)
  const lastService = current.areas.services.find(
    ({ id }) => id === lastScope.get(serviceParam),
  )
  const outlet = useOutlet({
    ...current,
    teams: scope.teamChoices,
    ...(scope.team ? { team: scope.team } : {}),
    ...(scope.project ? { project: scope.project } : {}),
    projects: scope.projectChoices ?? [],
    canManageProcess: allowed.some(({ action }) => action === 'process.manage'),
    focus: reportFocus?.locationKey === location.key ? reportFocus : undefined,
    rememberPoint: setReportFocus,
    unavailableReturn,
    ...(isStructure
      ? {
          workspaceStructure: {
            scope,
            service,
            serviceChoices,
            storageKey,
            onArea: updateArea,
            onService: updateService,
          },
        }
      : {}),
  } satisfies CurrentUser &
    TeamReportScope & {
      teams: Team[] | undefined
      workspaceStructure?: WorkspaceStructureContext
      unavailableReturn: typeof unavailableReturn
    })
  const stateMessage =
    state &&
    typeof state === 'object' &&
    'scopeMessage' in state &&
    typeof state.scopeMessage === 'string'
      ? state.scopeMessage
      : null
  const rememberDirectory =
    isStructure &&
    scope.ready &&
    !scope.invalid &&
    !removedScope &&
    (scope.team !== undefined ||
      scope.project !== undefined ||
      service !== undefined ||
      Boolean(skipScopeRestore))
  const rememberArea =
    !isStructure &&
    !restore &&
    !isUnavailable &&
    !missing &&
    !forbidden &&
    scope.ready &&
    (scope.team !== undefined || scope.project !== undefined) &&
    (!active || isProcessSetting)
  const rememberService =
    !isStructure &&
    !restore &&
    !missing &&
    !forbidden &&
    (service !== undefined ||
      location.pathname === routePaths.findings ||
      location.pathname === docsIndex)
  useEffect(() => {
    if (rememberDirectory) {
      rememberScope(storageKey, {
        team: scope.team?.id ?? '',
        project: scope.project?.id ?? '',
        service: service?.id ?? '',
      })
    } else if (rememberArea || rememberService) {
      rememberScope(storageKey, {
        ...(rememberArea
          ? { team: scope.team?.id ?? '', project: scope.project?.id ?? '' }
          : {}),
        ...(rememberService ? { service: service?.id ?? '' } : {}),
      })
    }
  }, [
    rememberArea,
    rememberDirectory,
    rememberService,
    scope.team,
    scope.project,
    service,
    storageKey,
  ])
  const rememberedServiceId = scope.remembered?.get(serviceParam)
  const restoring =
    restore &&
    (lastService !== undefined ||
      (scope.ready &&
        (scope.team !== undefined || scope.project !== undefined)))
  const areaMessage =
    stateMessage ??
    (restore && scope.ready && !restoring && lastScope.size > 0
      ? 'Последняя область недоступна. Выберите доступную область.'
      : null)
  const focusId = readTaskReturnFocus(state)
  useEffect(() => {
    const pageChanged = previousPath.current !== location.pathname
    previousPath.current = location.pathname
    if (pageChanged && !focusId && !location.hash) setWorkspaceScrollTop(0)
  }, [focusId, location.hash, location.key, location.pathname])

  useEffect(() => {
    const closeOnWide = () => {
      if (window.innerWidth > 640) setMenuOpen(false)
    }
    window.addEventListener('resize', closeOnWide)
    return () => {
      window.removeEventListener('resize', closeOnWide)
    }
  }, [])

  function updateArea(team: string, project?: string) {
    const settingPath = parentPath ? parentSetting?.path : active?.path
    const projectPage = [
      routePaths.checkProfile,
      routePaths.ciConfiguration,
      routePaths.baselines,
      routePaths.baselineReport,
    ].find((path) => matchPath(path, location.pathname))
    const componentPage = matchPath(
      routePaths.componentOverview,
      location.pathname,
    )
    const onDocumentation =
      matchPath(routePaths.serviceDocuments, location.pathname) ??
      routeParams?.serviceId
    const technicalPath = projectPage
      ? generatePath(
          projectPage === routePaths.baselineReport
            ? routePaths.baselines
            : projectPage,
          { projectId: project },
        )
      : componentPage
        ? generatePath(routePaths.componentOverview)
        : onDocumentation
          ? generatePath(routePaths.serviceDocuments, {
              serviceId: service?.id,
            })
          : isFindingsList
            ? routePaths.findings
            : undefined
    const nextPath = isStructure
      ? location.pathname
      : analysisSection
        ? isTaskDetail
          ? routePaths.taskList
          : location.pathname
        : (technicalPath ??
          settingPath ??
          (isReport ? routePaths.teamReport : routePaths.home))
    const { params: next, reset } = changeScope(params, team, project, {
      projectOnly:
        analysisSection !== undefined ||
        isFindingsList ||
        Boolean(componentPage ?? onDocumentation) ||
        isHome ||
        isStructure ||
        nextPath === routePaths.receiptJournal,
      keepDate: nextPath === routePaths.projectTimeline,
      keepFilters: isFindingsList
        ? findingFilters
        : isReceiptJournal
          ? receiptFilters
          : [],
    })
    if (projectPage) next.delete(projectParam)
    if (nextPath === routePaths.findings && service) {
      next.set(serviceParam, service.id)
    }
    rememberScope(storageKey, {
      team,
      project: project ?? '',
      ...(nextPath === routePaths.home || isStructure ? { service: '' } : {}),
    })
    void navigate(
      { pathname: nextPath, search: next.toString() },
      {
        state: {
          ...(isStructure ? { skipScopeRestore: true } : {}),
          scopeMessage:
            reset || location.hash || nextPath !== location.pathname
              ? 'Несовместимые параметры сброшены при смене области.'
              : null,
        },
      },
    )
  }

  function updateService(id: string) {
    const onDocumentation =
      matchPath(routePaths.serviceDocuments, location.pathname) ??
      routeParams?.serviceId
    const pathname = onDocumentation
      ? generatePath(routePaths.serviceDocuments, {
          serviceId: id || undefined,
        })
      : isStructure
        ? location.pathname
        : isFindingsList
          ? routePaths.findings
          : routePaths.home
    const previous = new URLSearchParams(params)
    previous.delete(serviceParam)
    const { params: next, reset } = changeScope(
      previous,
      (isStructure ? params.get(teamParam) : scope.team?.id) ?? '',
      (isStructure ? params.get(projectParam) : scope.project?.id) ?? '',
      { projectOnly: true, keepFilters: isFindingsList ? findingFilters : [] },
    )
    if (id && !onDocumentation) next.set(serviceParam, id)
    rememberScope(storageKey, { service: id })
    void navigate(
      { pathname, search: next.toString() },
      {
        state: {
          skipScopeRestore: true,
          scopeMessage:
            !usesService && pathname !== location.pathname
              ? 'Этот раздел не поддерживает фильтр по сервису. Сервис открыт на обзоре.'
              : reset || location.hash
                ? 'Несовместимые параметры сброшены при смене области.'
                : null,
        },
      },
    )
  }

  function updateView(value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set('view', value)
    else next.delete('view')
    const inspectingReport =
      reportHistoryDepth(state) > 0 &&
      (matchPath(routePaths.metricPassport, location.pathname) !== null ||
        matchPath(routePaths.metricCohort, location.pathname) !== null)
    const keepRouteState =
      inspectingReport ||
      matchPath(routePaths.savedView, location.pathname) !== null
    void navigate(
      {
        pathname: location.pathname,
        search: next.toString(),
        hash: location.hash,
      },
      {
        replace: inspectingReport,
        state: {
          ...(keepRouteState && state && typeof state === 'object'
            ? state
            : {}),
          scopeMessage: areaMessage,
          skipScopeRestore: true,
        },
      },
    )
  }

  async function signOut() {
    setLogout('pending')
    try {
      await session.logout()
    } catch {
      setLogout('failed')
    }
  }

  function goTo(pathname: string) {
    if (
      (pathname === location.pathname && analysisSection) ||
      (pathname === report.path &&
        (location.pathname === report.path ||
          location.pathname === routePaths.savedViews))
    ) {
      return { pathname, search: location.search, hash: location.hash }
    }
    const targetSetting = settingRoutes.find(({ path }) =>
      matchPath(path, pathname),
    )
    const targetReport = reportPaths.some((path) => matchPath(path, pathname))
    const canRestoreArea =
      !isStructure &&
      !hasTeamParam &&
      !hasProjectParam &&
      (active !== undefined || usesService)
    const pendingScope =
      isHome &&
      (targetReport || pathname === routePaths.workspaceStructure) &&
      ((hasTeamParam && scope.teams.isPending) ||
        (checkingProject && scope.projects.isPending))
    const requestedArea = canRestoreArea
      ? lastScope
      : pendingScope
        ? params
        : null
    const team = scope.team?.id ?? requestedArea?.get(teamParam)
    const project = scope.project?.id ?? requestedArea?.get(projectParam)
    const nextArea = new URLSearchParams()
    if (team) nextArea.set(teamParam, team)
    if (project) nextArea.set(projectParam, project)
    const validArea = !outsideAreas(current.areas, nextArea)
    const { params: next } = changeScope(
      params,
      validArea ? (team ?? '') : '',
      validArea ? (project ?? '') : '',
      {
        projectOnly:
          pathname === routePaths.receiptJournal ||
          (!targetSetting && !targetReport),
        keepDate: pathname === routePaths.projectTimeline,
      },
    )
    return linkWithService(
      pathname,
      next,
      service?.id ?? (!usesService ? (lastService?.id ?? '') : ''),
    )
  }

  if (isStructure && (removedScope || scope.invalid)) {
    const next = new URLSearchParams(params)
    if (scope.invalid) {
      if (!scope.team) next.delete(teamParam)
      if (!scope.project) next.delete(projectParam)
    }
    return (
      <Navigate
        to={{
          pathname: routePaths.workspaceStructure,
          search: next.toString(),
        }}
        state={{
          skipScopeRestore: true,
          scopeMessage: 'Часть выбранной области больше недоступна.',
        }}
        replace
      />
    )
  }

  if (!isUnavailable) {
    if (serviceDenied)
      return <UnavailableRedirect areaReason="service-unavailable" />
    if (
      !areaDenied &&
      scope.invalid &&
      scope.team &&
      hasProjectParam &&
      !restore
    )
      return <UnavailableRedirect areaReason="project-team" />
    if (missing || (isTaskDetail && noArea)) return <UnavailableRedirect />
    if (forbidden && !checkingScope) return <UnavailableRedirect forbidden />
    if (scopeFailure && (checkingScope || isHome))
      return <UnavailableRedirect error={scopeFailure} />
  }

  if (needsSetup && isDefaultStart && !checkingSetup)
    return <Navigate to={routePaths.welcome} replace />
  if (isWelcome && structure.isSuccess && !checkingSetup && !needsSetup)
    return <Navigate to={routePaths.home} replace />

  if (restoring && scope.ready) {
    const { params: previous } = changeScope(
      new URLSearchParams(),
      scope.team?.id ?? '',
      scope.project?.id ?? '',
      { projectOnly: true },
    )
    if (lastService) previous.set(serviceParam, lastService.id)
    return (
      <Navigate
        to={{ pathname: routePaths.home, search: previous.toString() }}
        state={
          scope.invalid || (rememberedServiceId && !lastService)
            ? {
                scopeMessage:
                  'Последняя область недоступна. Выберите доступную область.',
              }
            : null
        }
        replace
      />
    )
  }

  const teamError = scope.teams.isError && hasAreas
  const projectError = scope.projects.isError && !!scope.team
  const overview = hasAreas && canReadReport
  const groups: NavigationGroup[] = [
    {
      label: 'Рабочее пространство',
      pages: [
        ...(overview ? [{ path: routePaths.home, label: 'Обзор' }] : []),
        { path: routePaths.workspaceStructure, label: 'Структура' },
        ...(overview && current.areas.teams.length ? [report] : []),
        ...analysisNavigation.flatMap(({ path, label, children }) => [
          { path, label },
          ...children,
        ]),
      ],
    },
    { label: 'Инженерный контроль', pages: technicalLinks },
    {
      label: 'Организация',
      pages: allowed.filter(({ path }) => path !== routePaths.sourceLinks),
    },
    {
      label: 'Личные настройки',
      pages: allowed.filter(({ path }) => path === routePaths.sourceLinks),
    },
  ]
  const trail = workspaceTrail(
    location.pathname,
    groups.flatMap(({ pages }) => pages),
    goTo,
    state,
  )
  const sidebarActive = trail.findLast(
    ({ path }) =>
      path !== routePaths.home &&
      groups.some(({ pages }) => pages.some((page) => page.path === path)),
  )
  const activePath =
    sidebarActive?.path ?? (isHome ? routePaths.home : undefined)
  const canPersonalize =
    current.organization.status === 'active' &&
    Object.values(current.areas).some((areas) =>
      areas.some(({ status }) => status === 'active'),
    ) &&
    !checkingSetup &&
    !needsSetup &&
    !setupError &&
    !checkingScope &&
    !isWelcome &&
    !isUnavailable
  const allowedSections = sectionIds.filter((id) =>
    groups.some(({ pages }) =>
      pages.some(
        ({ path, pattern }) => navigationSection(pattern ?? path) === id,
      ),
    ),
  )

  function sectionsHiddenBySelection(selected: SectionId[]) {
    return sectionIds.filter((id) =>
      allowedSections.includes(id)
        ? !selected.includes(id)
        : preferences.hiddenSections.includes(id),
    )
  }

  function applyMenuPreset(
    menuPreset: WorkspacePresetId,
    customMenuPreset?: WorkspacePreferences['customMenuPreset'],
  ) {
    const sections =
      menuPreset === 'original'
        ? sectionIds
        : menuPreset === 'custom'
          ? (customMenuPreset ?? preferences.customMenuPreset)?.sections
          : overviewRoles[menuPreset].sections
    if (!sections) return false

    const saved = updatePreferences(
      {
        menuPreset,
        ...(customMenuPreset ? { customMenuPreset } : {}),
        hiddenSections: sectionIds.filter((id) => !sections.includes(id)),
      },
      { requirePersistence: true },
    )
    if (saved) setShowAll(false)
    return saved
  }

  function isHidden(path: string, pattern?: string) {
    const section = navigationSection(pattern ?? path)
    return (
      path !== activePath &&
      section !== undefined &&
      preferences.hiddenSections.includes(section)
    )
  }

  const hasHiddenPages = groups.some(({ pages }) =>
    pages.some(({ path, pattern }) => isHidden(path, pattern)),
  )
  const sidebar = {
    groups: showAll
      ? groups
      : groups.map((group) => ({
          ...group,
          pages: group.pages.filter(
            ({ path, pattern }) => !isHidden(path, pattern),
          ),
        })),
    active: activePath,
    showAll,
    onToggleAll: hasHiddenPages
      ? () => {
          setShowAll(!showAll)
        }
      : undefined,
    settingsOpen: personalDialog === 'settings',
    onSettings: () => {
      setMenuOpen(false)
      setPersonalDialog('settings')
    },
    isPage: sidebarActive ? sidebarActive === trail.at(-1) : isHome,
    goTo: (path: string) =>
      technicalLinks.some(
        ({ path: target, pattern }) =>
          target === path && matchPath(pattern, location.pathname),
      )
        ? location
        : goTo(path),
    organization: current.organization.name,
    name: current.user.display_name ?? 'Профиль',
    logout,
    signOut: () => void signOut(),
  }
  const scopeError =
    !isUnavailable && (teamError || projectError) ? (
      <ErrorState
        reason={
          teamError
            ? 'Не удалось загрузить команды'
            : 'Не удалось загрузить проекты'
        }
        retrying={scope.teams.isFetching || scope.projects.isFetching}
        onRetry={() => {
          const query = teamError ? scope.teams : scope.projects
          void query.refetch()
        }}
      />
    ) : null

  function skipOnboarding() {
    updatePreferences({ onboardingDone: true })
    setPersonalDialog(undefined)
  }

  function finishOnboarding(
    role: WorkspacePreferences['role'],
    selected: SectionId[],
  ) {
    const hiddenSections = sectionsHiddenBySelection(selected)
    const saved = updatePreferences(
      {
        onboardingDone: true,
        role,
        hiddenSections,
        preset: role === 'neutral' ? 'original' : role,
        ...menuPresetForSections(
          hiddenSections,
          role,
          preferences.customMenuPreset,
        ),
      },
      { requirePersistence: true },
    )
    if (!saved) return false

    setShowAll(false)
    setPersonalDialog(undefined)
    return true
  }

  return (
    <VisualMode value={visual.active}>
      <div
        className={sidebarCompact ? 'cp-shell cp-shell--compact' : 'cp-shell'}
        data-view={visual.active ? 'visual' : 'classic'}
      >
        <a className="cp-shell__skip" href={'#' + workspaceScrollId}>
          К содержимому
        </a>
        <aside className="cp-shell__navigation cp-workspace-chrome">
          <WorkspaceSidebar
            {...sidebar}
            compact={sidebarCompact}
            onToggleCompact={() => {
              setSidebarCompact(!sidebarCompact)
            }}
          />
        </aside>
        <header className="cp-shell__header cp-workspace-chrome">
          <Button
            className="cp-shell__menu"
            view="flat"
            size="m"
            aria-label="Разделы"
            title="Разделы"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true)
            }}
          >
            <Icon data={Bars} size={18} />
          </Button>
          <WorkspaceBreadcrumbs trail={trail} />
          {hasAreas && !isUnavailable && (
            <Button
              size="m"
              view={visual.active ? 'outlined' : 'flat'}
              onClick={visual.toggle}
              title={
                visual.active
                  ? 'Вернуться к старому виду'
                  : 'Открыть новый вид в этой вкладке'
              }
            >
              {visual.active ? 'Старый вид' : 'Новый вид'}
            </Button>
          )}
          {hasAreas && !isUnavailable && (
            <WorkspaceScope
              scope={scope}
              service={service}
              {...(!usesService && lastService
                ? { savedService: lastService.name }
                : {})}
              serviceChoices={serviceChoices}
              organization={current.organization.name}
              availableViews={availableViews}
              view={params.get('view')}
              onArea={updateArea}
              onService={updateService}
              onView={updateView}
              structure={
                isStructure ? undefined : goTo(routePaths.workspaceStructure)
              }
              open={scopeOpen}
              onOpenChange={setScopeOpen}
              error={scopeError}
            />
          )}
        </header>
        <WorkspacePanel
          title="Разделы"
          side="left"
          open={menuOpen}
          onClose={() => {
            setMenuOpen(false)
          }}
        >
          <WorkspaceSidebar
            {...sidebar}
            onNavigate={() => {
              setMenuOpen(false)
            }}
          />
        </WorkspacePanel>
        <main id={workspaceScrollId} tabIndex={-1} className="cp-shell__main">
          <Box className="cp-shell__content" maxWidth={layoutSizes.content}>
            {canPersonalize &&
              !(visual.active && isHome && scope.project) &&
              !preferences.onboardingDone &&
              personalDialog !== 'onboarding' && (
                <WorkspaceOnboardingOffer
                  onStart={() => {
                    setPersonalDialog('onboarding')
                  }}
                  onSkip={skipOnboarding}
                />
              )}
            {areaMessage && <p role="status">{areaMessage}</p>}
            {!scopeOpen && scopeError}
            {checkingSetup ? (
              <LoadingState />
            ) : setupError ? (
              <ErrorState
                reason="Не удалось проверить структуру организации"
                retrying={structure.isFetching}
                onRetry={() => {
                  void structure.refetch()
                }}
              />
            ) : checkingScope ? (
              teamError || projectError ? null : (
                <LoadingState
                  minHeight={360}
                  blocks={[{ width: '100%', height: 360 }]}
                />
              )
            ) : noArea ? (
              <EmptyState
                reason="inapplicable"
                titleAs="h1"
                title="Нет доступной области"
                icon={Layers}
                description="Обратитесь к администратору."
              />
            ) : (
              (outlet ?? (
                <WorkspaceOverview
                  api={api}
                  current={current}
                  preset={preferences.preset}
                  customPreset={preferences.customPreset}
                  onPreset={(preset) =>
                    updatePreferences({ preset }, { requirePersistence: true })
                  }
                  onSavePreset={(customPreset) =>
                    updatePreferences(
                      { preset: 'custom', customPreset },
                      { requirePersistence: true },
                    )
                  }
                  team={scope.team}
                  project={scope.project}
                  service={service}
                  report={
                    overview && scope.team ? goTo(report.path) : undefined
                  }
                />
              ))
            )}
          </Box>
        </main>
        {personalDialog === 'settings' && (
          <WorkspaceAppearance
            onClose={() => {
              setPersonalDialog(undefined)
            }}
            theme={preferences.theme}
            onTheme={(theme) =>
              updatePreferences({ theme }, { requirePersistence: true })
            }
            timeZone={preferences.timeZone}
            onTimeZone={(timeZone) =>
              updatePreferences({ timeZone }, { requirePersistence: true })
            }
            available={allowedSections}
            preset={preferences.menuPreset}
            customPreset={preferences.customMenuPreset}
            selected={allowedSections.filter(
              (id) => !preferences.hiddenSections.includes(id),
            )}
            onPreset={applyMenuPreset}
            onSavePreset={(customPreset) =>
              applyMenuPreset('custom', customPreset)
            }
            onRestart={
              canPersonalize
                ? () => {
                    setPersonalDialog('onboarding')
                  }
                : undefined
            }
          />
        )}
        {canPersonalize && personalDialog === 'onboarding' && (
          <WorkspaceOnboarding
            preferences={preferences}
            available={allowedSections}
            onFinish={finishOnboarding}
            onSkip={skipOnboarding}
          />
        )}
      </div>
    </VisualMode>
  )
}
