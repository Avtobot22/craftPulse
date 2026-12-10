import { PublicHome } from '@/pages/login'
import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { readSourceLinkResult, UnavailablePage } from '@/pages/unavailable'
import { ApiError, isUnavailableError } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  AccountShell,
  ErrorState,
  InspectionHistoryProvider,
  LoadingState,
} from '@/shared/ui'
import type { AppRuntime } from '../initialization/runtime'
import { sessionEndPath } from './session-navigation'

export function ProtectedRoute({ runtime }: { runtime: AppRuntime }) {
  const state = useSyncExternalStore(
    runtime.session.subscribe,
    runtime.session.getSnapshot,
  )
  const location = useLocation()
  if (
    location.pathname === '/' &&
    (state === 'anonymous' || state === 'expired')
  )
    return <PublicHome />
  if (state === 'anonymous') {
    return <Navigate to={sessionEndPath('anonymous', location)} replace />
  }
  if (state === 'expired' || state === 'signed-out')
    return <Navigate to={sessionEndPath(state, location)} replace />
  return <SessionGate runtime={runtime} />
}

function SessionGate({ runtime }: { runtime: AppRuntime }) {
  const location = useLocation()
  const query = useQuery(runtime.session.currentUserOptions())
  if (query.isPending) {
    if (
      location.pathname === '/' &&
      document.getElementById('root')?.hasAttribute('data-public-entry')
    )
      return <PublicHome />
    return <LoadingState />
  }
  if (query.error) {
    if (location.pathname === '/') return <PublicHome />
    const error = query.error
    if (isUnavailableError(error)) {
      return (
        <UnavailablePage
          api={runtime.api}
          correlationId={error.problem?.correlation_id}
          forbidden={error.kind === 'forbidden'}
        />
      )
    }
    return (
      <AccountShell
        title="Проверка сессии"
        description="Проверяем доступ к рабочему пространству."
      >
        <ErrorState
          reason="Не удалось проверить сессию"
          {...(error instanceof ApiError && error.problem
            ? { correlationId: error.problem.correlation_id }
            : {})}
          retrying={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
        <a href={routePaths.about}>О craftPulse</a>
      </AccountShell>
    )
  }
  // A source callback may return to a detail URL. Wait for explicit retry
  // before mounting the original route and querying its data.
  if (
    location.pathname !== routePaths.unavailable &&
    location.pathname !== routePaths.sourceLinks &&
    readSourceLinkResult(location.search)
  ) {
    return <UnavailablePage api={runtime.api} currentUser={query.data} />
  }
  return (
    <InspectionHistoryProvider key={query.data.accessRevision}>
      <Outlet context={query.data} />
    </InspectionHistoryProvider>
  )
}
