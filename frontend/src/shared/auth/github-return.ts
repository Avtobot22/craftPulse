import { safeReturnTo } from './return-to'

const key = 'craftpulse.github.return'

export function rememberGitHubReturn(returnTo: string) {
  try {
    sessionStorage.setItem(key, safeReturnTo(returnTo))
  } catch {
    // The provider can still sign in when browser storage is unavailable.
  }
}

export function restoreGitHubReturn() {
  const url = new URL(window.location.href)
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
