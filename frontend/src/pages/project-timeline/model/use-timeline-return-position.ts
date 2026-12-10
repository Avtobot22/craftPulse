import { useEffect } from 'react'
import { setWorkspaceScrollTop } from '@/shared/lib/workspace-scroll'
import type { TimelineReturn } from './timeline-return'

export function useTimelineReturnPosition(returnPosition: TimelineReturn) {
  const returnId = returnPosition?.focusId
  const scrollTop = returnPosition?.scrollTop
  useEffect(() => {
    if (!returnId || scrollTop === undefined) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(returnId)?.focus({ preventScroll: true })
      setWorkspaceScrollTop(scrollTop)
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [returnId, scrollTop])
}
