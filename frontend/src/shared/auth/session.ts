import { queryOptions } from '@tanstack/react-query'
import type { Query, QueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/shared/api'
import { ApiError } from '@/shared/api'
import {
  compareSessionAccess,
  readCurrentUser,
  sessionAccess,
} from './current-user'
import type { SessionAccess } from './current-user'
import {
  readLoginOrganization,
  rememberLoginOrganization,
} from './login-organization'

import { clearAccountIntent } from './account-intent'

const currentUserQueryKey = ['session', 'current-user'] as const

export type SessionState =
  'checking' | 'authenticated' | 'expired' | 'signed-out' | 'anonymous'

export class SessionController {
  private state: SessionState = 'checking'
  private access?: SessionAccess
  private accessRevision = 0
  private listeners = new Set<() => void>()
  private unsubscribe: () => void
  private loginOrganization = readLoginOrganization()

  private readonly api: ApiClient
  private readonly queries: QueryClient

  constructor(api: ApiClient, queries: QueryClient) {
    this.api = api
    this.queries = queries
    this.unsubscribe = api.onAuthRequired((absent) => {
      this.expire(absent)
    })
  }

  getSnapshot = (): SessionState => this.state
  getLoginOrganization = (): string | null => this.loginOrganization
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  currentUserOptions() {
    return queryOptions({
      queryKey: currentUserQueryKey,
      staleTime: 0,
      refetchOnWindowFocus: 'always',
      retry: false,
      queryFn: async ({ signal }) => {
        const response = await this.api.read('/me', readCurrentUser, { signal })
        if (this.state === 'expired' || this.state === 'signed-out')
          throw new ApiError('session-ended')
        const user = response.data
        const access = sessionAccess(user)
        const accessChange = compareSessionAccess(this.access, access)
        if (accessChange !== 'unchanged') {
          const currentUserQuery = this.queries
            .getQueryCache()
            .find({ queryKey: currentUserQueryKey, exact: true })
          const otherQueries = {
            predicate: (query: Query) => query !== currentUserQuery,
          }
          if (accessChange === 'reset') {
            this.api.clearSessionData()
            this.queries.removeQueries(otherQueries)
            this.queries.getMutationCache().clear()
            this.accessRevision += 1
          } else {
            // Revalidate under the new grants while keeping mounted forms and their drafts.
            void this.queries.invalidateQueries(otherQueries)
          }
        }
        this.access = access
        this.loginOrganization = rememberLoginOrganization(
          user.organization.slug,
        )
        this.setState('authenticated')
        return { ...user, accessRevision: this.accessRevision }
      },
    })
  }

  async logout(): Promise<void> {
    await this.api.logout()
    clearAccountIntent()
    this.api.endSession()
    this.queries.clear()
    this.setState('signed-out')
  }

  private expire(absent: boolean): void {
    this.api.endSession()
    this.queries.clear()
    this.setState(absent && this.state === 'checking' ? 'anonymous' : 'expired')
  }

  private setState(state: SessionState): void {
    if (this.state === state) return
    this.state = state
    for (const listener of this.listeners) listener()
  }

  dispose(): void {
    this.unsubscribe()
    this.listeners.clear()
  }
}
