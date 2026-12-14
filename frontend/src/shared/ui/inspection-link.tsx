import { Button } from '@gravity-ui/uikit'
import { useEffect } from 'react'
import type { MouseEvent } from 'react'
import {
  Link,
  NavigationType,
  useLocation,
  useNavigate,
  useSearchParams,
  useNavigationType,
} from 'react-router'
import type { LinkProps } from 'react-router'
import {
  readWorkspaceScrollTop,
  setWorkspaceScrollTop,
} from '../lib/workspace-scroll'

import { useInspectionEntry } from './inspection-history'

function isInspection(
  state: unknown,
): state is { fromInspection: true; inspectionFrom?: string } {
  return (
    !!state &&
    typeof state === 'object' &&
    'fromInspection' in state &&
    state.fromInspection === true
  )
}

// Keep one history entry per opened page, even when its filters change.
export function useInspectionSearchParams(): ReturnType<
  typeof useSearchParams
> {
  const [params, setParams] = useSearchParams()
  const state: unknown = useLocation().state
  if (!isInspection(state)) return [params, setParams]

  return [
    params,
    (next, options) => {
      const changes: unknown = options?.state
      setParams(next, {
        ...options,
        replace: true,
        state: {
          ...(changes && typeof changes === 'object' ? changes : {}),
          fromInspection: true,
          ...(typeof state.inspectionFrom === 'string'
            ? { inspectionFrom: state.inspectionFrom }
            : {}),
        },
      })
    },
  ]
}

const scrollableTable = '.cp-data-table, .cp-findings__scroll'

export function InspectionLink({
  id,
  pageCount = 1,
  ...props
}: Pick<
  LinkProps,
  | 'to'
  | 'children'
  | 'className'
  | 'role'
  | 'tabIndex'
  | 'aria-current'
  | 'aria-disabled'
  | 'onClickCapture'
> & {
  id: string
  pageCount?: number
}) {
  const { pathname, search, hash } = useLocation()
  const { save } = useInspectionEntry()

  function remember(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.button ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    const table = event.currentTarget.closest(scrollableTable)
    save((entry) => {
      entry.position = {
        id,
        top: readWorkspaceScrollTop(),
        pageCount,
        tableTop: table?.scrollTop ?? 0,
        tableLeft: table?.scrollLeft ?? 0,
      }
    })
  }

  return (
    <Link
      {...props}
      id={id}
      state={{ fromInspection: true, inspectionFrom: pathname + search + hash }}
      onClick={remember}
    />
  )
}

function useHistoryReturnPosition() {
  const { entry } = useInspectionEntry()
  return useNavigationType() === NavigationType.Pop
    ? entry?.position
    : undefined
}

export function useInspectionPageCount(prefix = '') {
  const position = useHistoryReturnPosition()
  return position?.id.startsWith(prefix) ? position.pageCount : 1
}

export function useInspectionReturn(
  ready: boolean,
  prefix = '',
  restoreFocus = false,
) {
  const { hash } = useLocation()
  const candidate = useHistoryReturnPosition()
  const position = candidate?.id.startsWith(prefix) ? candidate : undefined
  useEffect(() => {
    if (!ready) return
    if (!position && !hash) return

    const frame = window.requestAnimationFrame(() => {
      const link = position && document.getElementById(position.id)
      if (position && link) {
        const table = link.closest(scrollableTable)
        if (table) {
          table.scrollTop = position.tableTop
          table.scrollLeft = position.tableLeft
        }
        if (restoreFocus && document.activeElement === document.body)
          link.focus({ preventScroll: true })
        setWorkspaceScrollTop(position.top)
      } else if (hash) {
        document.getElementById(hash.slice(1))?.scrollIntoView()
      }
    })
    return () => {
      window.cancelAnimationFrame(frame)
    }
  }, [position, hash, ready, restoreFocus])
}

export function InspectionBack({
  label = 'Назад',
  fallbackTo,
  outlined = false,
}: { label?: string; fallbackTo?: LinkProps['to']; outlined?: boolean } = {}) {
  const state: unknown = useLocation().state
  const navigate = useNavigate()
  if (!isInspection(state)) {
    if (!fallbackTo) return null
    return outlined ? (
      <Button
        component={Link}
        to={fallbackTo}
        role="link"
        size="m"
        view="outlined"
      >
        {label}
      </Button>
    ) : (
      <Link to={fallbackTo}>{label}</Link>
    )
  }

  return (
    <Button
      view="outlined"
      size="m"
      type="button"
      onClick={() => void navigate(-1)}
    >
      {label}
    </Button>
  )
}
