import { queryOptions } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/shared/api'
import { ApiError } from '@/shared/api'
import { readCurrentUser, sessionAccessKey } from './current-user'
import {
  readLoginOrganization,
  rememberLoginOrganization,
} from './login-organization'

const currentUserQueryKey = ['session', 'current-user'] as const

export type SessionState =
  'checking' | 'authenticated' | 'expired' | 'signed-out'

export class SessionController {
  private state: SessionState = 'checking'
  private accessKey?: string
  private listeners = new Set<() => void>()
  private unsubscribe: () => void
  private loginOrganization = readLoginOrganization()

  private readonly api: ApiClient
  private readonly queries: QueryClient

  constructor(api: ApiClient, queries: QueryClient) {
    this.api = api
    this.queries = queries
    this.unsubscribe = api.onAuthRequired(() => {
      this.expire()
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
        const accessKey = sessionAccessKey(user)
        // A new session or a permission change invalidates reads started with the previous rights.
        if (this.accessKey !== undefined && this.accessKey !== accessKey) {
          this.api.clearSessionData()
          const currentUserQuery = this.queries
            .getQueryCache()
            .find({ queryKey: currentUserQueryKey })
          this.queries.removeQueries({
            predicate: (query) => query !== currentUserQuery,
          })
          this.queries.getMutationCache().clear()
        }
        this.accessKey = accessKey
        this.loginOrganization = rememberLoginOrganization(
          user.organization.slug,
        )
        this.setState('authenticated')
        return user
      },
    })
  }

  async logout(): Promise<void> {
    await this.api.logout()
    this.api.endSession()
    this.queries.clear()
    this.setState('signed-out')
  }

  private expire(): void {
    this.api.endSession()
    this.queries.clear()
    this.setState('expired')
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
