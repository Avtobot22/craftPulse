import { isOrganizationSlug, safeReturnTo } from './return-to'

export type AccountIntent =
  | { kind: 'enter' | 'create'; returnTo: string }
  | {
      kind: 'invite'
      returnTo: string
      slug: string
      username: string
      token: string
    }

const key = 'craftpulse.account.pending'
let inMemory: AccountIntent | undefined

export function invitationFromLink(
  search: URLSearchParams,
  hash: string,
): AccountIntent | null {
  const slug = search.get('org'),
    username = search.get('user'),
    token = new URLSearchParams(hash.slice(1)).get('token')
  if (!isOrganizationSlug(slug) || !username || !token) return null
  return { kind: 'invite', slug, username, token, returnTo: '/' }
}

export function rememberAccountIntent(intent: AccountIntent): boolean {
  inMemory = intent
  try {
    sessionStorage.setItem(key, JSON.stringify(intent))
    inMemory = undefined
    return true
  } catch {
    return false
  }
}
export function readAccountIntent(): AccountIntent {
  if (inMemory) return inMemory
  try {
    const stored = sessionStorage.getItem(key)
    if (stored) {
      const data: unknown = JSON.parse(stored)
      if (
        data &&
        typeof data === 'object' &&
        'kind' in data &&
        'returnTo' in data
      ) {
        const returnTo = safeReturnTo(data.returnTo)
        if (data.kind === 'enter' || data.kind === 'create')
          return { kind: data.kind, returnTo }
        if (
          data.kind === 'invite' &&
          'slug' in data &&
          isOrganizationSlug(data.slug) &&
          'username' in data &&
          typeof data.username === 'string' &&
          'token' in data &&
          typeof data.token === 'string'
        )
          return {
            kind: 'invite',
            slug: data.slug,
            username: data.username,
            token: data.token,
            returnTo,
          }
      }
    }
  } catch {
    /* The same-tab flow also works in memory when storage is disabled. */
  }
  return { kind: 'enter', returnTo: '/' }
}
export function clearAccountIntent() {
  inMemory = undefined
  try {
    sessionStorage.removeItem(key)
  } catch {
    /* Storage is optional for password sign-in. */
  }
}
export function entryIntent(
  params: URLSearchParams,
  kind: 'enter' | 'create' = 'enter',
): AccountIntent {
  if (params.get('continue') === '1') return readAccountIntent()
  return { kind, returnTo: safeReturnTo(params.get('return_to')) }
}
export function continuation(path: string, params: URLSearchParams): string {
  const next = new URLSearchParams()
  if (params.get('continue') === '1') next.set('continue', '1')
  const returnTo = safeReturnTo(params.get('return_to'))
  if (returnTo !== '/') next.set('return_to', returnTo)
  return path + (next.size ? '?' + next.toString() : '')
}
