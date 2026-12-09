import { useEffect } from 'react'
import type { MouseEvent } from 'react'
import {
  Link,
  NavigationType,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router'
import type { LinkProps } from 'react-router'

import { useInspectionEntry } from './inspection-history'

const scrollableTable = '.cp-data-table, .cp-findings__scroll'

export function InspectionLink({
  id,
  pageCount = 1,
  ...props
}: Pick<LinkProps, 'to' | 'children'> & { id: string; pageCount?: number }) {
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
        top: window.scrollY,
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
        window.scrollTo({ top: position.top })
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
}: { label?: string; fallbackTo?: LinkProps['to'] } = {}) {
  const state: unknown = useLocation().state
  const navigate = useNavigate()
  if (
    !state ||
    typeof state !== 'object' ||
    !('fromInspection' in state) ||
    state.fromInspection !== true
  )
    return fallbackTo ? <Link to={fallbackTo}>{label}</Link> : null

  return (
    <button type="button" onClick={() => void navigate(-1)}>
      {label}
    </button>
  )
}
