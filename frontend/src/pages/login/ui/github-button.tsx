import { LogoGithub } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import { startGitHub } from '../api/account'
import { accountError } from '../model/account-errors'
import { FormFeedback } from './form-feedback'

export function GitHubButton({
  slug,
  returnTo,
  description,
}: {
  slug?: string
  returnTo?: string
  description?: string
}) {
  const link = !slug
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const sending = useRef(false)
  async function start() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await startGitHub(
        slug ? { intent: 'login', slug } : { intent: 'link' },
        returnTo,
      )
    } catch (e) {
      setError(
        accountError(
          e,
          link
            ? 'Войдите в организацию ещё раз, чтобы привязать GitHub.'
            : 'Не удалось начать вход через GitHub.',
        ),
      )
      sending.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const reset = () => {
      sending.current = false
      setBusy(false)
    }
    window.addEventListener('pageshow', reset)
    return () => {
      window.removeEventListener('pageshow', reset)
    }
  }, [])

  return (
    <div className="cp-account__stack">
      <FormFeedback
        description={description}
        error={error}
        pending={busy}
        message="Переходим к GitHub…"
      />
      <Button
        type="button"
        size="xl"
        view="outlined"
        loading={busy}
        onClick={() => void start()}
      >
        <Button.Icon>
          <Icon data={LogoGithub} aria-hidden="true" />
        </Button.Icon>
        {link ? 'Привязать GitHub' : 'Войти через GitHub'}
      </Button>
    </div>
  )
}
