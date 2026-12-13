import { useState } from 'react'
import { QueryClient, useQuery } from '@tanstack/react-query'
import { readArray, readRecord, readString } from '@/shared/api'
import { rememberGitHubLinkOrigin, rememberGitHubReturn } from '@/shared/auth'

export type EmailPurpose = 'register' | 'link' | 'reset'
export interface OrganizationChoice {
  slug: string
  name: string
}

export class AccountRequestError extends Error {
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}

async function request(
  path: string,
  body?: Record<string, string>,
  signal?: AbortSignal,
) {
  const response = await fetch('/api/v1/session/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    ...(body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  })
  if (!response.ok) {
    const problem: unknown = await response.json().catch(() => null)
    const code =
      problem &&
      typeof problem === 'object' &&
      'code' in problem &&
      typeof problem.code === 'string'
        ? problem.code
        : ''
    throw new AccountRequestError(response.status, code)
  }
  return response
}

export function useAccountOptions(enabled = true) {
  const [publicQueries] = useState(() => new QueryClient())
  return useQuery(
    {
      enabled,
      queryKey: ['public-account-options'],
      queryFn: async ({ signal }) => {
        const value = readRecord(
          await (await request('account/options', undefined, signal)).json(),
        )
        if (
          typeof value.email !== 'boolean' ||
          typeof value.github !== 'boolean'
        )
          throw new Error('Invalid account options')
        return {
          email: value.email,
          github: value.github,
          localRegistration: value.local_registration === true,
        }
      },
      retry: false,
    },
    publicQueries,
  )
}

async function readMethods(slug: string, signal: AbortSignal) {
  const res = await fetch(
    '/api/v1/session/methods/' + encodeURIComponent(slug),
    { credentials: 'same-origin', cache: 'no-store', signal },
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error('methods')
  const data: unknown = await res.json()
  if (
    !data ||
    typeof data !== 'object' ||
    !('local' in data) ||
    typeof data.local !== 'boolean' ||
    !('sso_host' in data) ||
    typeof data.sso_host !== 'string'
  )
    throw new Error('methods')
  return {
    local: data.local,
    host: data.sso_host,
    github: 'github' in data && data.github === true,
  }
}

export function useOrganizationMethods(slug: string | null) {
  const [queries] = useState(() => new QueryClient())
  return useQuery(
    {
      queryKey: ['public-login-methods', slug],
      queryFn: ({ signal }) => readMethods(slug ?? '', signal),
      enabled: slug !== null,
      retry: false,
    },
    queries,
  )
}

export async function requestEmailCode(email: string, purpose: EmailPurpose) {
  const result = readRecord(
    await (await request('email/code', { email, purpose })).json(),
  )
  return readString(result.challenge)
}
export async function verifyEmail(
  challenge: string,
  code: string,
  password: string,
) {
  await request('email/verify', { challenge, code, password })
}
export async function loginWithEmail(
  email: string,
  password: string,
  slug?: string,
) {
  await request(
    'email/login',
    slug ? { email, password, slug } : { email, password },
  )
}
export type GitHubIntent =
  { intent: 'login'; slug: string } | { intent: 'link' }
export async function startGitHub(intent: GitHubIntent, returnTo = '/') {
  const result = readRecord(
    await (await request('github/start', intent)).json(),
  )
  const url = new URL(readString(result.url), window.location.origin)
  if (url.protocol !== 'https:' && url.origin !== window.location.origin)
    throw new Error('Invalid provider URL')
  if (url.username || url.password) throw new Error('Invalid provider URL')
  if (intent.intent === 'login') rememberGitHubReturn(returnTo)
  else rememberGitHubLinkOrigin(returnTo)
  window.location.assign(url.href)
}
export async function readAccountOrganizations(
  signal: AbortSignal,
): Promise<{ organizations: OrganizationChoice[]; emailVerified: boolean }> {
  const result = readRecord(
    await (await request('account/organizations', undefined, signal)).json(),
  )
  const organizations = readArray(result.organizations, (value) => {
    const org = readRecord(value)
    return { slug: readString(org.slug), name: readString(org.name) }
  })
  return { organizations, emailVerified: result.email_verified === true }
}
export async function selectOrganization(slug: string) {
  await request('account/select', { slug })
}
export async function createOrganization(
  slug: string,
  organizationName: string,
  displayName: string,
) {
  await request('account/organizations', {
    slug,
    organization_name: organizationName,
    display_name: displayName,
  })
}
export async function acceptAccountInvitation(
  slug: string,
  username: string,
  token: string,
  displayName: string,
) {
  await request('account/enrollments', {
    slug,
    username,
    token,
    display_name: displayName,
  })
}
