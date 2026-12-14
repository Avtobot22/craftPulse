import { useLocation } from 'react-router'
import { useInspectionSearchParams } from './inspection-link'
import { pageSizes } from './pagination-page-size'

function readHistory(state: unknown): string[] {
  const cursors =
    state && typeof state === 'object' && 'pageCursors' in state
      ? state.pageCursors
      : null
  return Array.isArray(cursors) &&
    cursors.every((cursor) => typeof cursor === 'string')
    ? cursors
    : []
}

export function useCursorSearch(keys = { cursor: 'cursor', limit: 'limit' }) {
  const [search, setSearch] = useInspectionSearchParams()
  const state: unknown = useLocation().state
  const cursor = search.get(keys.cursor) ?? ''
  const limit =
    pageSizes.find((size) => String(size) === search.get(keys.limit)) ??
    pageSizes[0]

  function updateFilters(changes: Record<string, string>) {
    const params = new URLSearchParams(search)
    for (const [name, value] of Object.entries(changes)) {
      if (value) params.set(name, value)
      else params.delete(name)
    }
    params.delete(keys.cursor)
    setSearch(params, { preventScrollReset: true, state: null })
  }

  function goTo(target: string, pageCursors: string[], size: string) {
    const params = new URLSearchParams(search)
    if (target) params.set(keys.cursor, target)
    else params.delete(keys.cursor)
    if (size === String(pageSizes[0])) params.delete(keys.limit)
    else params.set(keys.limit, size)
    setSearch(params, {
      preventScrollReset: true,
      state: {
        ...(state && typeof state === 'object' ? state : {}),
        pageCursors,
      },
    })
  }

  return {
    search,
    filter: (name: string, value: string) => {
      updateFilters({ [name]: value })
    },
    updateFilters,
    page: { limit, cursor, previous: cursor ? readHistory(state) : [], goTo },
  }
}
