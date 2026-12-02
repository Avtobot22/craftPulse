import { Button } from '@gravity-ui/uikit'
import { useEffect, useState } from 'react'
import { startGitHub } from '../api/account'
import { accountError } from '../model/account-errors'

export function GitHubButton({ slug }: { slug?: string }) {
  const link = !slug
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    const reset = () => {
      setBusy(false)
    }
    window.addEventListener('pageshow', reset)
    return () => {
      window.removeEventListener('pageshow', reset)
    }
  }, [])
  async function start() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await startGitHub(slug ? { intent: 'login', slug } : { intent: 'link' })
    } catch (e) {
      setError(
        accountError(
          e,
          link
            ? 'Войдите в организацию ещё раз, чтобы привязать GitHub.'
            : 'Не удалось начать вход через GitHub.',
        ),
      )
      setBusy(false)
    }
  }
  return (
    <div className="cp-account__stack">
      <Button
        type="button"
        size="xl"
        view="outlined"
        loading={busy}
        onClick={() => void start()}
      >
        {link ? 'Привязать GitHub' : 'Войти через GitHub'}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
