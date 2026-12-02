import {
  ArrowRightFromSquare,
  Bars,
  ChartLine,
  ChevronDown,
  House,
  CircleInfo,
  Layers,
  Palette,
  Person,
} from '@gravity-ui/icons'
import { Container, Grid, Select, Text } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import {
  generatePath,
  Link,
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
import {
  contentGridProps,
  selectTheme,
  themeNames,
  useThemePreference,
  layoutSizes,
  readTaskReturnFocus,
  routePaths,
} from '@/shared/config'
import type { ReportPointFocus, TeamReportScope } from '@/shared/config'
import {
  Brand,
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
import { useUnavailableReturn } from '../model/unavailable-return'
import { useScope } from '../model/use-scope'
import { NavigationIcon } from './navigation-icon'
import { WorkspaceOverview } from './workspace-overview'
import './home-page.css'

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

const settings = [
  {
    path: routePaths.sourceLinks,
    action: 'profile.manage',
    label: 'Личный доступ к источникам',
  },
  {
    path: routePaths.installation,
    action: 'installation.read',
    label: 'Диагностика установки',
  },
  {
    path: routePaths.organization,
    action: 'org.manage',
    label: 'Структура организации',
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
]

const settingRoutes = [...settings, ...adminDetailRoutes]

const views = [
  { value: 'overview', label: 'Обзор', action: 'report.read' },
  { value: 'tasks', label: 'Задачи и история', action: 'tasks.read' },
  { value: 'delivery', label: 'MR и CI', action: 'mr.read' },
  { value: 'security', label: 'Код и безопасность', action: 'findings.read' },
  { value: 'docs', label: 'Документация', action: 'docs.read' },
]

export function HomePage({
  api,
  session,
}: {
  api: ApiClient
  session: SessionController
}) {
  const theme = useThemePreference()
  const current = useOutletContext<CurrentUser>()
  const location = useLocation()
  const navigate = useNavigate()
  const [reportFocus, setReportFocus] = useState<ReportPointFocus>()
  const content = useRef<HTMLElement>(null)
  const navButton = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [logout, setLogout] = useState<'idle' | 'pending' | 'failed'>('idle')
  const hasAreas = Object.values(current.areas).some(
    (areas) => areas.length > 0,
  )
  const storageKey = `craftpulse.scope.${current.organization.id}.${current.user.id}`
  const isUnavailable = location.pathname === routePaths.unavailable
  const params = new URLSearchParams(isUnavailable ? '' : location.search)
  const routeParams = useMatches().at(-1)?.params
  const projectId = routeParams?.projectId
  const serviceId = routeParams?.serviceId ?? params.get(serviceParam)
  const service = current.areas.services.find(({ id }) => id === serviceId)
  const serviceChoices = current.areas.services.filter(
    (area) => area.status === 'active' || area.id === serviceId,
  )
  const docsIndex = generatePath(routePaths.serviceDocuments)

  const areaDenied =
    outsideAreas(current.areas, params, projectId) ||
    (location.pathname === routePaths.home &&
      params.has(serviceParam) &&
      !service)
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
  const technicalLinks = hasAreas
    ? technicalNavigation.filter(({ action }) =>
        current.actions.includes(action),
      )
    : []
  const scope = useScope(
    api,
    hasAreas,
    storageKey,
    params,
    restore,
    current.areas,
    Boolean(analysisSection ?? technicalAction) ||
      (isHome && Boolean(service ?? params.get(projectParam))),
    areaDenied || isUnavailable,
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
  const journalOrigin =
    parentPath === routePaths.receiptJournal &&
    state &&
    typeof state === 'object' &&
    'journalSearch' in state &&
    typeof state.journalSearch === 'string' &&
    state.journalSearch.startsWith('?')
      ? state.journalSearch
      : ''
  const parentLocation =
    parentSetting?.path === routePaths.receiptJournal
      ? { pathname: parentSetting.path, search: journalOrigin }
      : parentSetting
        ? goTo(parentSetting.path)
        : undefined
  const parentState =
    parentPath === routePaths.receiptJournal &&
    state &&
    typeof state === 'object' &&
    'journalState' in state
      ? state.journalState
      : undefined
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
  const checkingScope = checkingTeam || checkingProject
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
  const noArea = !hasAreas && !currentSetting && !isWelcome && !isUnavailable
  const unavailableReturn = useUnavailableReturn(
    current,
    storageKey,
    location,
    !missing && !forbidden && !noArea && !checkingScope && !scopeFailure,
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
  } satisfies CurrentUser &
    TeamReportScope & {
      teams: Team[] | undefined
      unavailableReturn: typeof unavailableReturn
    })
  const areaMessage =
    state &&
    typeof state === 'object' &&
    'scopeMessage' in state &&
    typeof state.scopeMessage === 'string'
      ? state.scopeMessage
      : null
  const hasRememberedTeam = scope.remembered?.has(teamParam) ?? false
  const rememberedService = current.areas.services.find(
    ({ id }) => id === scope.remembered?.get(serviceParam),
  )
  const restoring = Boolean(
    rememberedService ?? (hasRememberedTeam && scope.ready && scope.team),
  )
  const focusId = readTaskReturnFocus(state)
  useEffect(() => {
    const main = content.current
    const heading = main?.querySelector('h1')
    if (heading) {
      heading.tabIndex = -1
      heading.dataset.routeFocus = 'true'
    }
    const opener = focusId ? document.getElementById(focusId) : null
    const target = opener && main?.contains(opener) ? opener : (heading ?? main)
    if (opener && target === opener) opener.focus()
    else {
      target?.focus({ preventScroll: true })
      if (document.scrollingElement?.scrollTop)
        document.scrollingElement.scrollTop = 0
    }
  }, [
    location.pathname,
    focusId,
    missing,
    noArea,
    restoring,
    checkingScope,
    checkingSetup,
    setupError,
  ])

  function updateArea(team: string, project?: string) {
    const nextPath = analysisSection
      ? isTaskDetail
        ? routePaths.taskList
        : location.pathname
      : routeParams?.serviceId
        ? docsIndex
        : isFindingsList
          ? routePaths.findings
          : (active?.path ??
            (isReport ? routePaths.teamReport : routePaths.home))
    const { params: next, reset } = changeScope(params, team, project, {
      projectOnly:
        analysisSection !== undefined ||
        isFindingsList ||
        nextPath === docsIndex ||
        isHome,
      keepDate: nextPath === routePaths.projectTimeline,
    })
    if (!team) rememberScope(storageKey, '', '')
    void navigate(
      { pathname: nextPath, search: next.toString() },
      {
        state: {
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
      : isFindingsList
        ? routePaths.findings
        : routePaths.home
    const previous = new URLSearchParams(params)
    previous.delete(serviceParam)
    const { params: next, reset } = changeScope(previous, '')
    if (id && !onDocumentation) next.set(serviceParam, id)
    rememberScope(storageKey, '', '', id)
    void navigate(
      { pathname, search: next.toString() },
      {
        state: {
          skipScopeRestore: true,
          scopeMessage:
            reset ||
            params.has(teamParam) ||
            location.hash ||
            (pathname !== location.pathname && !onDocumentation)
              ? 'Несовместимые параметры сброшены при смене области.'
              : null,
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
    const { params: next } = changeScope(
      params,
      params.get(teamParam) ?? '',
      params.get(projectParam) ?? '',
      {
        projectOnly: Boolean(
          technicalRouteAction(pathname) ?? taskAnalysisSection(pathname),
        ),
        keepDate: pathname === routePaths.projectTimeline,
      },
    )
    if (service) {
      if (pathname === docsIndex)
        pathname = generatePath(routePaths.serviceDocuments, {
          serviceId: service.id,
        })
      if (pathname === routePaths.findings || pathname === routePaths.home)
        next.set(serviceParam, service.id)
    }
    return { pathname, search: next.toString() }
  }

  if (!isUnavailable) {
    if (missing || (isTaskDetail && noArea)) return <UnavailableRedirect />
    if (forbidden && !checkingScope) return <UnavailableRedirect forbidden />
    if (scopeFailure && (checkingScope || isHome))
      return <UnavailableRedirect error={scopeFailure} />
  }

  if (needsSetup && isDefaultStart && !checkingSetup)
    return <Navigate to={routePaths.welcome} replace />
  if (isWelcome && structure.isSuccess && !checkingSetup && !needsSetup)
    return <Navigate to={routePaths.home} replace />

  if (rememberedService)
    return (
      <Navigate
        to={{
          pathname: routePaths.home,
          search: new URLSearchParams({
            [serviceParam]: rememberedService.id,
          }).toString(),
        }}
        replace
      />
    )

  if (restoring && scope.team) {
    const { params: previous } = changeScope(
      new URLSearchParams(),
      scope.team.id,
      scope.project?.id,
    )
    return (
      <Navigate
        to={{ pathname: routePaths.home, search: previous.toString() }}
        state={
          scope.invalid
            ? { scopeMessage: 'Последний проект недоступен.' }
            : null
        }
        replace
      />
    )
  }

  const teamError = scope.teams.isError && hasAreas
  const projectError = scope.projects.isError && !!scope.team
  const overview = hasAreas && canReadReport
  const hasNavigation =
    overview ||
    allowed.length > 0 ||
    analysisNavigation.length > 0 ||
    technicalLinks.length > 0
  const themeControl = (
    <label>
      Тема
      <select
        value={theme}
        onChange={(event) => {
          selectTheme(event.target.value)
        }}
      >
        {Object.entries(themeNames).map(([id, label]) => (
          <option value={id} key={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div
      className={hasNavigation ? 'cp-shell' : 'cp-shell cp-shell--without-nav'}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menuOpen && !event.defaultPrevented) {
          setMenuOpen(false)
          navButton.current?.focus()
        }
      }}
    >
      <a
        className="cp-shell__skip"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault()
          const heading = content.current?.querySelector('h1')
          if (heading) {
            heading.tabIndex = -1
            delete heading.dataset.routeFocus
          }
          const target = heading ?? content.current
          target?.focus()
        }}
      >
        К содержимому
      </a>
      <header className="cp-shell__header">
        <div className="cp-shell__identity">
          <Link
            to={routePaths.home}
            aria-label="craftPulse, рабочее пространство"
          >
            <Brand />
          </Link>
          <span className="cp-shell__org" title={current.organization.name}>
            <Layers aria-hidden="true" />
            {current.organization.name}
          </span>
        </div>
        <Link className="cp-shell__about" to="/about">
          <CircleInfo aria-hidden="true" />О craftPulse
        </Link>
        {hasNavigation && (
          <button
            className="cp-shell__menu"
            ref={navButton}
            type="button"
            aria-expanded={menuOpen}
            aria-controls="main-navigation"
            onClick={() => {
              setMenuOpen(!menuOpen)
            }}
          >
            <Bars aria-hidden="true" /> Разделы
          </button>
        )}
        {!hasNavigation && themeControl}
        <div className="cp-shell__profile" role="group" aria-label="Профиль">
          <span className="cp-shell__avatar" aria-hidden="true">
            <Person />
          </span>
          <div className="cp-shell__account">
            <span>{current.user.display_name ?? 'Профиль'}</span>
            <Link to="/account/security">Способы входа</Link>
          </div>
          <button
            type="button"
            className="cp-shell__logout"
            aria-label="Выход"
            title="Выход"
            disabled={logout === 'pending'}
            onClick={() => void signOut()}
          >
            <ArrowRightFromSquare aria-hidden="true" />
            <span>Выход</span>
          </button>
        </div>
      </header>
      {hasNavigation && (
        <div className="cp-shell__navigation">
          <nav
            id="main-navigation"
            aria-label="Основная навигация"
            data-open={menuOpen}
          >
            <Link className="cp-shell__mobile-about" to="/about">
              <CircleInfo aria-hidden="true" />О craftPulse
            </Link>
            {(overview || analysisNavigation.length > 0) && (
              <h2 className="cp-shell__group-title">Рабочее пространство</h2>
            )}
            {overview && (
              <Link
                aria-current={isHome ? 'page' : undefined}
                to={goTo(routePaths.home)}
                onClick={() => {
                  setMenuOpen(false)
                  if (isHome && menuOpen) navButton.current?.focus()
                }}
              >
                <House aria-hidden="true" />
                Обзор
              </Link>
            )}
            {overview && scope.team && (
              <Link
                aria-current={
                  location.pathname === report.path
                    ? 'page'
                    : isReport
                      ? 'location'
                      : undefined
                }
                to={goTo(report.path)}
                onClick={() => {
                  setMenuOpen(false)
                  if (location.pathname === report.path && menuOpen)
                    navButton.current?.focus()
                }}
              >
                <ChartLine aria-hidden="true" />
                {report.label}
              </Link>
            )}
            {analysisNavigation.map(({ path, label, children }) => (
              <div key={path}>
                {[{ path, label }, ...children].map((item) => (
                  <Link
                    key={item.path}
                    aria-current={
                      location.pathname === item.path
                        ? 'page'
                        : item.path === path && analysisSection?.path === path
                          ? 'location'
                          : undefined
                    }
                    to={goTo(item.path)}
                    onClick={() => {
                      setMenuOpen(false)
                      if (location.pathname === item.path && menuOpen)
                        navButton.current?.focus()
                    }}
                  >
                    <NavigationIcon path={item.path} />
                    {item.label}
                  </Link>
                ))}
              </div>
            ))}
            {technicalLinks.length > 0 && (
              <h2 className="cp-shell__group-title">Инженерный контроль</h2>
            )}
            {technicalLinks.map(({ path, pattern, label }) => {
              const isCurrent = matchPath(pattern, location.pathname) !== null
              return (
                <Link
                  key={path}
                  aria-current={isCurrent ? 'page' : undefined}
                  to={isCurrent ? location : goTo(path)}
                  onClick={() => {
                    setMenuOpen(false)
                    if (isCurrent && menuOpen) navButton.current?.focus()
                  }}
                >
                  <NavigationIcon path={pattern} />
                  {label}
                </Link>
              )
            })}
            {allowed.length > 0 && (
              <div role="group" aria-labelledby="settings-heading">
                <Text
                  className="cp-shell__group-title"
                  id="settings-heading"
                  as="h2"
                  variant="subheader-1"
                >
                  Настройки
                </Text>
                {allowed.map(({ path, label }) => (
                  <Link
                    key={path}
                    aria-current={
                      active?.path === path
                        ? 'page'
                        : parentSetting?.path === path
                          ? 'location'
                          : undefined
                    }
                    to={goTo(path)}
                    onClick={() => {
                      setMenuOpen(false)
                      if (location.pathname === path && menuOpen)
                        navButton.current?.focus()
                    }}
                  >
                    <NavigationIcon path={path} />
                    {label}
                  </Link>
                ))}
              </div>
            )}
            <div className="cp-shell__utility">
              <div className="cp-shell__theme">
                <Palette aria-hidden="true" />
                {themeControl}
              </div>
            </div>
          </nav>
        </div>
      )}
      {hasAreas && !isUnavailable && (
        <div className="cp-shell__scope">
          <button
            className="cp-shell__scope-toggle"
            type="button"
            aria-expanded={scopeOpen}
            aria-controls="workspace-scope"
            onClick={() => {
              setScopeOpen(!scopeOpen)
            }}
          >
            <span>Область просмотра</span>
            <span className="cp-shell__scope-value">
              {[
                scope.team?.name,
                scope.project?.name,
                service?.name,
                availableViews.find(({ value }) => value === params.get('view'))
                  ?.label,
              ]
                .filter(Boolean)
                .join(' · ') || current.organization.name}
            </span>
            <ChevronDown aria-hidden="true" />
          </button>
          <div
            className="cp-shell__controls"
            id="workspace-scope"
            data-open={scopeOpen}
            role="group"
            aria-label="Выбор области"
          >
            <label>
              Команда
              <select
                value={scope.team?.id ?? ''}
                disabled={!scope.teams.isSuccess}
                onChange={(event) => {
                  updateArea(event.target.value)
                }}
              >
                <option value="">
                  {scope.teams.isPending
                    ? 'Загрузка команд…'
                    : 'Выберите команду'}
                </option>
                {!teamError &&
                  scope.teamChoices?.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Проект
              <select
                value={scope.project?.id ?? ''}
                disabled={!scope.projectChoices}
                onChange={(event) => {
                  updateArea(scope.team?.id ?? '', event.target.value)
                }}
              >
                <option value="">
                  {scope.team && scope.projects.isPending
                    ? 'Загрузка проектов…'
                    : 'Выберите проект'}
                </option>
                {!projectError &&
                  scope.projectChoices?.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
            {serviceChoices.length > 0 && (
              <div className="cp-shell__service">
                <span id="shell-service-label">Сервис</span>
                <Select
                  aria-labelledby="shell-service-label"
                  size="l"
                  filterable
                  hasClear
                  placeholder="Выберите сервис"
                  filterPlaceholder="Найти сервис"
                  value={service ? [service.id] : []}
                  options={serviceChoices.map(({ id, name }) => ({
                    value: id,
                    content: name,
                  }))}
                  onUpdate={([id]) => {
                    updateService(id ?? '')
                  }}
                />
              </div>
            )}
            {availableViews.length > 0 && (
              <label>
                Вид панели
                <select
                  disabled={
                    hasRememberedTeam &&
                    (scope.teams.isPending ||
                      Boolean(scope.team && scope.projects.isPending))
                  }
                  value={
                    availableViews.find(
                      ({ value }) => value === params.get('view'),
                    )?.value ?? ''
                  }
                  onChange={(event) => {
                    const value = event.target.value
                    if (value) params.set('view', value)
                    else params.delete('view')
                    const inspectingReport =
                      reportHistoryDepth(state) > 0 &&
                      (matchPath(
                        routePaths.metricPassport,
                        location.pathname,
                      ) !== null ||
                        matchPath(
                          routePaths.metricCohort,
                          location.pathname,
                        ) !== null)
                    const keepRouteState =
                      inspectingReport ||
                      matchPath(routePaths.savedView, location.pathname) !==
                        null
                    void navigate(
                      {
                        pathname: location.pathname,
                        search: params.toString(),
                        hash: location.hash,
                      },
                      {
                        replace: inspectingReport,
                        state: {
                          ...(keepRouteState &&
                          state &&
                          typeof state === 'object'
                            ? state
                            : {}),
                          scopeMessage: areaMessage,
                          skipScopeRestore: true,
                        },
                      },
                    )
                  }}
                >
                  <option value="">По умолчанию</option>
                  {availableViews.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      )}
      <main
        id="main-content"
        ref={content}
        tabIndex={-1}
        className="cp-shell__main"
      >
        <Container
          maxWidth={layoutSizes.content}
          paddingBlock={{ xs: 'spacing-4', m: 'spacing-6', xl: 'spacing-8' }}
        >
          <Grid {...contentGridProps}>
            <div className="cp-shell__content">
              {logout === 'failed' && (
                <p role="alert">
                  Не удалось завершить выход. Повторите попытку.
                </p>
              )}
              {areaMessage && <p role="status">{areaMessage}</p>}
              {!isUnavailable && (teamError || projectError) && (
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
              )}
              {(currentSetting ?? (isHome && scope.team)) && (
                <nav aria-label="Хлебные крошки" className="cp-shell__crumbs">
                  <ol>
                    {scope.team && <li>{scope.team.name}</li>}
                    {scope.project && <li>{scope.project.name}</li>}
                    {currentSetting && <li>Настройки</li>}
                    {parentLocation && parentSetting && (
                      <li>
                        <Link to={parentLocation} state={parentState}>
                          {parentSetting.label}
                        </Link>
                      </li>
                    )}
                    <li aria-current="page">
                      {currentSetting?.label ?? 'Обзор'}
                    </li>
                  </ol>
                </nav>
              )}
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
                  <LoadingState />
                )
              ) : noArea ? (
                <section className="cp-shell__empty">
                  <Layers aria-hidden="true" />
                  <Text as="h1" variant="header-1">
                    Нет доступной области
                  </Text>
                  <p>Обратитесь к администратору.</p>
                </section>
              ) : (
                (outlet ?? (
                  <WorkspaceOverview
                    api={api}
                    current={current}
                    teams={scope.teamChoices}
                    projects={scope.projectChoices}
                    team={scope.team}
                    project={scope.project}
                    service={service}
                    canSetUp={canSetUp}
                    report={
                      overview && scope.team ? goTo(report.path) : undefined
                    }
                    goTo={goTo}
                    onTeam={(id) => {
                      updateArea(id)
                    }}
                    onProject={(id) => {
                      updateArea(scope.team?.id ?? '', id)
                    }}
                    onService={updateService}
                  />
                ))
              )}
            </div>
          </Grid>
        </Container>
      </main>
    </div>
  )
}
