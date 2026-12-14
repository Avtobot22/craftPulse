import { routePaths } from './routes'

export interface ReportPointFocus {
  locationKey: string
  targetId: string
  seriesId: string
  pointStart: string
  revisionId: string
  scrollTop?: number
  restoreKeyboardFocus?: boolean
  chartSeries?: string
}

export interface TeamReportScope {
  team?: { id: string; name: string }
  project?: { id: string; name: string }
  projects: readonly { id: string; name: string }[]
  canManageProcess: boolean
  focus: ReportPointFocus | undefined
  rememberPoint: (point: ReportPointFocus | undefined) => void
}

export const teamReportReturnState = { fromTeamReport: true }

export function savedViewsReturnLink(state: unknown) {
  if (
    !state ||
    typeof state !== 'object' ||
    !('savedViewsSearch' in state) ||
    typeof state.savedViewsSearch !== 'string'
  ) {
    return undefined
  }

  return {
    to: { pathname: routePaths.savedViews, search: state.savedViewsSearch },
    state: {
      pageCursors: 'pageCursors' in state ? state.pageCursors : undefined,
      ...('reportSearch' in state && typeof state.reportSearch === 'string'
        ? { reportSearch: state.reportSearch }
        : {}),
    },
  }
}
