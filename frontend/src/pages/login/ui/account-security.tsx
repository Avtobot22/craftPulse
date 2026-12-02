import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { useAccountOptions, useOrganizationMethods } from '../api/account'
import { githubError } from '../model/account-errors'
import { AccountShell } from './account-shell'
import { EmailFlow } from './email-flow'
import { GitHubButton } from './github-button'

export function AccountSecurity() {
  const [params] = useSearchParams(),
    options = useAccountOptions()
  const member = useOutletContext<CurrentUser>()
  const methods = useOrganizationMethods(member.organization.slug)
  const [linked, setLinked] = useState(false)
  const reason = params.get('github_error')
  const message =
    reason === 'unlinked'
      ? 'Сначала подтвердите почту этой учётной записи, затем повторите привязку GitHub.'
      : githubError(reason)
  return (
    <AccountShell title="Способы входа">
      {(options.data?.email === true || methods.data?.github === true) && (
        <p>
          Здесь вы можете добавить способы входа для текущей учётной записи.
          Ваши права и история работы в организации сохранятся.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      {params.get('linked') === 'github' && (
        <p role="status">
          Профиль GitHub привязан. Теперь с ним можно входить в эту организацию.
        </p>
      )}
      {options.isPending && (
        <p role="status">Проверяем доступные способы входа…</p>
      )}
      {options.isError && (
        <>
          <p role="alert">Не удалось загрузить способы входа.</p>
          <Button onClick={() => void options.refetch()}>Повторить</Button>
        </>
      )}
      {methods.isError && (
        <p role="alert">
          Не удалось проверить способы входа организации.{' '}
          <Button onClick={() => void methods.refetch()}>
            Повторить проверку
          </Button>
        </p>
      )}
      {options.data?.email && (
        <section className="cp-account__stack">
          <h2>Почта и пароль</h2>
          {linked ? (
            <p role="status">
              Почта подтверждена. Теперь вы можете войти по email и паролю.
            </p>
          ) : (
            <EmailFlow
              purpose="link"
              onComplete={() => {
                setLinked(true)
              }}
            />
          )}
        </section>
      )}
      {methods.data?.github && (
        <section className="cp-account__stack">
          <h2>GitHub</h2>
          <p>
            Профиль GitHub можно привязать после подтверждения почты этой
            учётной записи.
          </p>
          <GitHubButton />
        </section>
      )}
      {options.data &&
        !options.data.email &&
        methods.isSuccess &&
        !methods.data?.github && (
          <p>
            Дополнительные способы входа в этой установке пока не настроены.
          </p>
        )}
      <Link to="/account/choose">Выбрать организацию</Link>
      <Link to="/">Вернуться в рабочее пространство</Link>
    </AccountShell>
  )
}
