import { routePaths } from '@/shared/config'
import { safeReturnTo } from './return-to'

const key = 'craftpulse.github.return'
const linkKey = 'craftpulse.github.linkFromSources'

export function rememberGitHubLinkOrigin(path: string) {
  try {
    if (path === routePaths.sourceLinks) sessionStorage.setItem(linkKey, '1')
    else sessionStorage.removeItem(linkKey)
  } catch {
    // The callback still lands on the account security page.
  }
}

export function rememberGitHubReturn(returnTo: string) {
  try {
    sessionStorage.setItem(key, safeReturnTo(returnTo))
  } catch {
    // The provider can still sign in when browser storage is unavailable.
  }
}

export function restoreGitHubReturn() {
  const url = new URL(window.location.href)
  if (
    url.pathname === '/account/security' &&
    (url.searchParams.get('linked') === 'github' ||
      url.searchParams.has('github_error'))
  ) {
    try {
      if (sessionStorage.getItem(linkKey) !== '1') return
      sessionStorage.removeItem(linkKey)
      const error = url.searchParams.get('github_error')
      const search = error
        ? '?' + new URLSearchParams({ github_error: error }).toString()
        : ''
      window.history.replaceState(
        window.history.state,
        '',
        routePaths.sourceLinks + search,
      )
    } catch {
      // Keep the original callback page if session storage is disabled.
    }
    return
  }
  const completed =
    url.pathname === '/' && url.hash === '#github-login-complete'
  const failed =
    /^\/login(?:\/[^/]+)?$/.test(url.pathname) &&
    url.searchParams.has('github_error')
  if (!completed && !failed) return

  let returnTo = '/'
  try {
    returnTo = safeReturnTo(sessionStorage.getItem(key))
    sessionStorage.removeItem(key)
  } catch {
    // Without a saved destination, the normal login URL is enough.
  }

  if (completed) {
    window.history.replaceState(window.history.state, '', returnTo)
  } else if (returnTo !== '/') {
    url.searchParams.set('return_to', returnTo)
    window.history.replaceState(
      window.history.state,
      '',
      url.pathname + url.search,
    )
  }
}
