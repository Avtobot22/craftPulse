import { useEffect, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { readTaskReturnFocus, taskAnalysisLinks } from '@/shared/config'
import type { TaskDetailSearch, TaskOrigin } from '@/shared/config'

export function TaskDetailLink({
  taskId,
  params,
  focusId = `task-link-${taskId}`,
  children,
  preserveHistoryFocus = false,
  preserveTableScroll = false,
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
  preserveHistoryFocus?: boolean
  preserveTableScroll?: boolean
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
  const restoreFocus = readTaskReturnFocus(location.state) === focusId
  const state: unknown = location.state
  const position =
    preserveTableScroll &&
    restoreFocus &&
    state &&
    typeof state === 'object' &&
    'taskTablePosition' in state
      ? state.taskTablePosition
      : undefined
  useEffect(() => {
    const link = ref.current
    if (!restoreFocus || !link) return
    const active = document.activeElement
    // A paginated source may finish loading after the shell has focused its heading.
    if (
      active !== document.body &&
      !active?.matches('#main-content, #main-content h1')
    )
      return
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
      const table = link.closest('.cp-data-table')
      if (table) {
        table.scrollTop = position.top
        table.scrollLeft = position.left
      }
      if (window.scrollY !== position.windowTop)
        window.scrollTo({ top: position.windowTop, behavior: 'instant' })
      link.focus({ preventScroll: true })
    } else {
      link.focus()
    }
  }, [restoreFocus, position])

  async function openTask(event: MouseEvent<HTMLAnchorElement>) {
    if (!isSameTabActivation(event)) return
    event.preventDefault()
    if (opening.current) return
    opening.current = true
    try {
      const table = preserveTableScroll
        ? ref.current?.closest('.cp-data-table')
        : null
      // Save the opener on the list entry so both the Back link and browser Back restore it.
      await navigate(
        { pathname, search: taskOrigin.search, hash },
        {
          replace: true,
          preventScrollReset: true,
          state: {
            ...(typeof state === 'object' && state !== null ? state : {}),
            ...returnState,
            taskReturnFocus: returnFocusId,
            ...(table
              ? {
                  taskTablePosition: {
                    top: table.scrollTop,
                    left: table.scrollLeft,
                    windowTop: window.scrollY,
                  },
                }
              : {}),
            ...(returnFocusId !== focusId
              ? {
                  taskReturnScrollTop: window.scrollY,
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
        preserveHistoryFocus ? (event) => void openTask(event) : undefined
      }
    >
      {children}
    </Link>
  )
}

export function TaskReturnLink({ origin }: { origin: TaskOrigin }) {
  const navigate = useNavigate()
  return (
    <Link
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
    </Link>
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
