import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { useAccountOptions, useOrganizationMethods } from '../api/account'
import { githubError } from '../model/account-errors'
import { AccountShell, EmptyState, SectionTitle } from '@/shared/ui'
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
      ? 'Войдите с логином организации или подтвердите почту учётной записи и повторите привязку GitHub.'
      : githubError(reason)
  return (
    <AccountShell
      title="Способы входа"
      description="Подключение способов входа для текущей учётной записи."
    >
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
          <SectionTitle>Почта и пароль</SectionTitle>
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
          <SectionTitle>GitHub</SectionTitle>
          <p>
            Подтвердите свой профиль на GitHub, чтобы входить с ним в эту
            организацию.
          </p>
          <GitHubButton />
        </section>
      )}
      {options.data &&
        !options.data.email &&
        methods.isSuccess &&
        !methods.data?.github && (
          <EmptyState title="Дополнительные способы входа в этой установке пока не настроены." />
        )}
      <Link to="/account/choose">Выбрать организацию</Link>
      <Link to="/">Вернуться в рабочее пространство</Link>
    </AccountShell>
  )
}
