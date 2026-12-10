import { generatePath, matchPath } from 'react-router'
import type { To } from 'react-router'
import { safeReturnTo } from '@/shared/auth'
import {
  readTaskOrigin,
  routePaths as paths,
  savedViewsReturnLink,
} from '@/shared/config'
import { adminDetailRoutes } from './admin-navigation'

export interface NavigationPage {
  path: string
  label: string
  pattern?: string
}
export interface NavigationGroup {
  label: string
  pages: NavigationPage[]
}

export type WorkspaceCrumb = NavigationPage & {
  to?: To
  state?: unknown
  viaHistory?: boolean
}

const pages = [
  ...adminDetailRoutes,
  {
    path: paths.organization,
    label: 'Настройка структуры',
    parent: paths.workspaceStructure,
  },
  {
    path: paths.users + '/:userId',
    label: 'Карточка пользователя',
    parent: paths.users,
  },
  { path: paths.welcome, label: 'Первый запуск' },
  { path: paths.unavailable, label: 'Объект или область недоступны' },
  { path: paths.taskDetail, label: 'Карточка задачи', parent: paths.taskList },
  {
    path: paths.projectTimeline,
    label: 'Таймлайн проекта',
    parent: paths.taskList,
  },
  { path: paths.projectSprints, label: 'Спринты', parent: paths.taskList },
  {
    path: paths.savedViews,
    label: 'Сохранённые срезы',
    parent: paths.teamReport,
  },
  {
    path: paths.savedView,
    label: 'Сохранённое представление',
    parent: paths.savedViews,
  },
  {
    path: paths.metricPassport,
    label: 'Паспорт метрики',
    parent: paths.teamReport,
  },
  {
    path: paths.metricCohort,
    label: 'Когорта метрики',
    parent: paths.metricPassport,
  },
  {
    path: paths.mergeRequestSummary,
    label: 'Сводка MR',
    parent: paths.mergeRequestQueue,
  },
  { path: paths.pipeline, label: 'Сборка CI' },
  {
    path: paths.pipelineJob,
    label: 'Попытки задания CI',
    parent: paths.pipeline,
  },
  {
    path: paths.baselineReport,
    label: 'Отчёт запуска',
    parent: paths.baselines,
  },
  {
    path: paths.findingDetail,
    label: 'Карточка находки',
    parent: paths.findings,
  },
  {
    path: paths.exceptionCreate,
    label: 'Новое исключение',
    parent: paths.findingDetail,
  },
  {
    path: paths.exceptionExtend,
    label: 'Продление исключения',
    parent: paths.exceptions,
  },
  {
    path: paths.technicalComparisonSetup,
    label: 'Техническое сравнение',
    parent: paths.componentOverview,
  },
  {
    path: paths.technicalComparison,
    label: 'Сравнение ревизий',
    parent: paths.componentOverview,
  },
  {
    path: paths.documentationRoots,
    label: 'Корни документации',
    parent: paths.serviceDocuments,
  },
  {
    path: paths.documentationFinding,
    label: 'Находка по документации',
    parent: paths.findings,
  },
]

const overview = { path: paths.home, label: 'Обзор' }

export function workspaceTrail(
  pathname: string,
  navigation: NavigationPage[],
  goTo: (path: string) => To,
  state: unknown,
): WorkspaceCrumb[] {
  const match = pages.find(({ path }) => matchPath(path, pathname))
  const current: NavigationPage =
    match ??
    navigation.find(({ path, pattern }) =>
      matchPath(pattern ?? path, pathname),
    ) ??
    (pathname === paths.home
      ? overview
      : { path: pathname, label: 'Страница недоступна' })
  const params = matchPath(
    match?.path ?? current.pattern ?? current.path,
    pathname,
  )?.params
  const trail: WorkspaceCrumb[] = [current]
  const seen = new Set([current.path])
  const taskOrigin = readTaskOrigin(state)
  const inspectionOrigin =
    state &&
    typeof state === 'object' &&
    'fromInspection' in state &&
    state.fromInspection === true &&
    'inspectionFrom' in state &&
    typeof state.inspectionFrom === 'string'
      ? new URL(
          safeReturnTo(state.inspectionFrom),
          'https://craftpulse.invalid',
        )
      : undefined
  let parent =
    match?.path === paths.documentationFinding &&
    inspectionOrigin &&
    matchPath(paths.serviceDocuments, inspectionOrigin.pathname)
      ? paths.serviceDocuments
      : match?.parent
  while (parent && !seen.has(parent)) {
    seen.add(parent)
    const listed = navigation.find(
      ({ path, pattern }) => (pattern ?? path) === parent,
    )
    const detail = pages.find(({ path }) => path === parent)
    // These intermediate pages share the current route's access rules.
    const inherited =
      parent === paths.pipeline ||
      parent === paths.metricPassport ||
      parent === paths.savedViews ||
      (parent === paths.findingDetail &&
        navigation.some(({ path }) => path === paths.findings))
    const page = listed ?? (inherited ? detail : undefined)
    const savedViewsReturn =
      parent === paths.savedViews ? savedViewsReturnLink(state) : undefined
    if (page && savedViewsReturn) {
      trail.unshift({ ...page, ...savedViewsReturn })
    } else if (page) {
      const returnToTaskList =
        parent === paths.taskList && taskOrigin?.pathname === paths.taskList
          ? taskOrigin
          : undefined
      const returnToInspectionList =
        inspectionOrigin && matchPath(parent, inspectionOrigin.pathname)
          ? inspectionOrigin
          : undefined
      const origin =
        parent === paths.receiptJournal && state && typeof state === 'object'
          ? state
          : null
      const journalSearch =
        origin &&
        'journalSearch' in origin &&
        typeof origin.journalSearch === 'string' &&
        origin.journalSearch.startsWith('?')
          ? origin.journalSearch
          : ''
      trail.unshift({
        ...page,
        to:
          parent === paths.receiptJournal
            ? { pathname: parent, search: journalSearch }
            : (returnToTaskList ??
              (returnToInspectionList
                ? returnToInspectionList.pathname +
                  returnToInspectionList.search +
                  returnToInspectionList.hash
                : goTo(generatePath(parent, params)))),
        viaHistory:
          returnToTaskList?.returnViaHistory === true ||
          returnToInspectionList !== undefined,
        state:
          origin && 'journalState' in origin ? origin.journalState : undefined,
      })
    }
    parent = detail?.parent
  }

  if (
    !seen.has(paths.home) &&
    navigation.some(({ path }) => path === paths.home)
  ) {
    trail.unshift({ ...overview, to: goTo(paths.home) })
  }
  return trail
}
