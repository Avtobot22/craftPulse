import { Button } from '@gravity-ui/uikit'
import { useEffect, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { readTaskReturnFocus, taskAnalysisLinks } from '@/shared/config'
import type { TaskDetailSearch, TaskOrigin } from '@/shared/config'
import {
  readWorkspaceScrollTop,
  setWorkspaceScrollTop,
} from '../lib/workspace-scroll'

const scrollContainer = '.cp-data-table'

export function TaskDetailLink({
  taskId,
  params,
  focusId = `task-link-${taskId}`,
  children,
  preserveHistoryState = false,
  preserveTableScroll = false,
  restoreFocusOnReturn = false,
  returnFocusId = focusId,
  returnPageCount,
  returnSearch,
  returnState,
  fragment,
}: {
  taskId: string
  params?: TaskDetailSearch
  focusId?: string
  children: ReactNode
  preserveHistoryState?: boolean
  preserveTableScroll?: boolean
  restoreFocusOnReturn?: boolean
  returnFocusId?: string
  returnPageCount?: number
  returnSearch?: string
  returnState?: Readonly<Record<string, unknown>>
  fragment?: string
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const { pathname, search, hash } = location
  const to =
    taskAnalysisLinks.taskDetail(taskId, params) +
    (fragment ? '#' + encodeURIComponent(fragment) : '')
  const taskOrigin: TaskOrigin = {
    pathname,
    search: returnSearch ?? search,
    hash,
    focusId: returnFocusId,
  }
  const ref = useRef<HTMLAnchorElement>(null)
  const opening = useRef(false)
  const state: unknown = location.state
  const position =
    (preserveTableScroll || restoreFocusOnReturn) &&
    readTaskReturnFocus(state) === focusId &&
    state &&
    typeof state === 'object' &&
    'taskTablePosition' in state
      ? state.taskTablePosition
      : undefined
  useEffect(() => {
    const link = ref.current
    if (!link) return
    if (
      position &&
      typeof position === 'object' &&
      'top' in position &&
      typeof position.top === 'number' &&
      'left' in position &&
      typeof position.left === 'number' &&
      'windowTop' in position &&
      typeof position.windowTop === 'number'
    ) {
      const table = link.closest(scrollContainer)
      if (table) {
        table.scrollTop = position.top
        table.scrollLeft = position.left
      }
      if (restoreFocusOnReturn && document.activeElement === document.body)
        link.focus({ preventScroll: true })
      if (readWorkspaceScrollTop() !== position.windowTop)
        setWorkspaceScrollTop(position.windowTop)
    }
  }, [position, restoreFocusOnReturn])

  async function openTask(event: MouseEvent<HTMLAnchorElement>) {
    if (!isSameTabActivation(event)) return
    event.preventDefault()
    if (opening.current) return
    opening.current = true
    try {
      const table = preserveTableScroll
        ? ref.current?.closest(scrollContainer)
        : null
      const scrollTop = readWorkspaceScrollTop()
      // Save the list position on its history entry for both ways of going back.
      await navigate(
        { pathname, search: taskOrigin.search, hash },
        {
          replace: true,
          preventScrollReset: true,
          state: {
            ...(typeof state === 'object' && state !== null ? state : {}),
            ...returnState,
            taskReturnFocus: returnFocusId,
            ...(table || restoreFocusOnReturn
              ? {
                  taskTablePosition: {
                    top: table?.scrollTop ?? 0,
                    left: table?.scrollLeft ?? 0,
                    windowTop: scrollTop,
                  },
                }
              : {}),
            ...(returnFocusId !== focusId
              ? {
                  taskReturnScrollTop: scrollTop,
                  taskReturnPageCount: returnPageCount,
                }
              : {}),
          },
        },
      )
      await navigate(to, {
        state: { taskOrigin: { ...taskOrigin, returnViaHistory: true } },
      })
    } finally {
      opening.current = false
    }
  }

  return (
    <Link
      ref={ref}
      id={focusId}
      to={to}
      state={{ taskOrigin }}
      onClick={
        preserveHistoryState ? (event) => void openTask(event) : undefined
      }
    >
      {children}
    </Link>
  )
}

export function TaskReturnLink({ origin }: { origin: TaskOrigin }) {
  const navigate = useNavigate()
  return (
    <Button
      component={Link}
      role="link"
      size="m"
      view="outlined"
      to={origin}
      replace
      state={{ taskReturnFocus: origin.focusId }}
      onClick={(event) => {
        if (!origin.returnViaHistory || !isSameTabActivation(event)) return
        event.preventDefault()
        void navigate(-1)
      }}
    >
      Назад
    </Button>
  )
}

function isSameTabActivation(event: MouseEvent<HTMLAnchorElement>) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.shiftKey
  )
}
