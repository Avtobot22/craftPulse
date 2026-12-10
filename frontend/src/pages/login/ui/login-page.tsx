import { LogoGitlab } from '@gravity-ui/icons'
import { Button, Icon, TextInput } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import {
  clearAccountIntent,
  continuation,
  createLoginPageUrl,
  isOrganizationSlug,
  navigateToLogin,
  safeReturnTo,
} from '@/shared/auth'
import type { SessionController } from '@/shared/auth'
import { PendingStatus } from '@/shared/ui'
import { loginErrorMessage } from '../model/login-errors'
import { useOrganizationMethods } from '../api/account'
import { githubError } from '../model/account-errors'
import { GitHubButton } from './github-button'
import { AccountEntry, EmailLogin } from './account-entry'
import { LocalAccountForm } from './local-account-form'
import { LoginShell } from './login-shell'
import { LoginModes } from './login-modes'

export function LoginPage({ session }: { session: SessionController }) {
  const { orgSlug } = useParams<'orgSlug'>()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const organization = orgSlug ?? null
  const returnTo = safeReturnTo(params.get('return_to'))
  const errorCode = params.get('login_error')
  const correlationId = params.get('correlation_id')
  const hasDiagnosticId =
    errorCode === 'provider_unavailable' &&
    correlationId !== null &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      correlationId,
    )
  const error = errorCode ? loginErrorMessage(errorCode) : null
  const started = useRef(false)
  const [redirecting, setRedirecting] = useState(false)
  const valid = isOrganizationSlug(organization)
  const methods = useOrganizationMethods(valid && !error ? organization : null)
  const githubMessage = githubError(params.get('github_error'))
  useEffect(() => {
    function reset() {
      started.current = false
      setRedirecting(false)
    }
    window.addEventListener('pageshow', reset)
    return () => {
      window.removeEventListener('pageshow', reset)
    }
  }, [])
  function begin() {
    if (!valid || started.current) return
    started.current = true
    setRedirecting(true)
    navigateToLogin(organization, returnTo)
  }
  const personal = createLoginPageUrl(null, returnTo)
  const searchAddress = params.get('address')
  const choose =
    personal + '&choose=1' + (valid ? '&address=' + organization : '')
  if (error)
    return (
      <LoginShell
        title="Не удалось войти"
        description="Вход прерван. Можно повторить попытку или выбрать другой способ."
        backTo={valid ? createLoginPageUrl(organization, returnTo) : personal}
      >
        <div role="alert">
          {error.title && <strong>{error.title}</strong>}
          <p>{error.message}</p>
        </div>
        {error.retry && valid && (
          <>
            <Button view="normal" loading={redirecting} onClick={begin}>
              {error.action}
            </Button>
            <PendingStatus
              pending={redirecting}
              message="Переходим к GitLab…"
            />
          </>
        )}
        <Button
          component={Link}
          to={choose}
          replace
          role="link"
          view="outlined"
        >
          Вернуться к началу
        </Button>
        {hasDiagnosticId && (
          <label>
            Код диагностики для поддержки
            <TextInput
              size="l"
              value={correlationId}
              readOnly
              onFocus={(event) => {
                event.target.select()
              }}
            />
          </label>
        )}
      </LoginShell>
    )
  if (!organization && !params.has('choose'))
    return <AccountEntry mode="login" />
  if (!organization) {
    const register = continuation(
      '/register',
      new URLSearchParams({ return_to: returnTo }),
    )
    const create = register + (register.includes('?') ? '&' : '?') + 'create=1'
    return (
      <LoginShell
        title="Вход по адресу организации"
        backTo={personal}
        description="Переход к форме входа конкретной организации."
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const slug = new FormData(event.currentTarget).get('slug')
            if (isOrganizationSlug(slug))
              void navigate(createLoginPageUrl(slug, returnTo))
          }}
        >
          <label>
            Адрес организации
            <TextInput
              size="l"
              name="slug"
              defaultValue={
                isOrganizationSlug(searchAddress)
                  ? searchAddress
                  : (session.getLoginOrganization() ?? '')
              }
              placeholder="design-team"
              controlProps={{
                required: true,
                pattern: '[a-z0-9\\-]{2,40}',
                maxLength: 40,
                'aria-describedby': 'login-address-hint',
              }}
            />
          </label>
          <p className="cp-login-hint" id="login-address-hint">
            Введите короткий адрес из ссылки для входа. В /o/design-team это
            design-team.
          </p>
          <Button view="normal" size="xl" type="submit">
            Продолжить
          </Button>
        </form>
        <Link to={create}>Создать организацию</Link>
        <LoginModes mode="address" returnTo={returnTo} />
      </LoginShell>
    )
  }
  if (!valid || methods.data === null)
    return (
      <LoginShell
        title="Проверьте адрес организации"
        backTo={choose}
        description="По этой ссылке вход не настроен. Уточните адрес у администратора или введите другой."
      >
        <Button
          component={Link}
          to={choose}
          role="link"
          view="normal"
          size="xl"
        >
          Указать другой адрес
        </Button>
        <Link to={personal}>Войти в личный аккаунт</Link>
      </LoginShell>
    )
  return (
    <LoginShell
      title="Вход"
      backTo={choose}
      description={
        <>
          Организация <strong>{organization}</strong>
        </>
      }
    >
      {githubMessage && <p role="alert">{githubMessage}</p>}
      {params.get('recovered') === '1' && (
        <p role="status">
          Пароль изменён. Войдите в организацию с новым паролем.
        </p>
      )}
      {methods.isPending && (
        <p className="cp-login-method-status" role="status">
          Проверяем способы входа…
        </p>
      )}
      {methods.isError && (
        <div className="cp-login-method-status cp-account__stack">
          <p role="alert">Не удалось загрузить способы входа.</p>
          <Button onClick={() => void methods.refetch()}>Повторить</Button>
        </div>
      )}
      {methods.data && (
        <section className="cp-account__stack">
          <h2>Почта и пароль</h2>
          <EmailLogin
            key={organization}
            organization={organization}
            description="Войдите с учётной записью, у которой есть доступ к организации."
            onSuccess={() => {
              clearAccountIntent()
              window.location.assign(returnTo)
            }}
          >
            <Link
              to={
                '/recover?' +
                new URLSearchParams({
                  organization,
                  return_to: returnTo,
                }).toString()
              }
            >
              Забыли пароль?
            </Link>
          </EmailLogin>
        </section>
      )}
      {methods.data && (methods.data.github || methods.data.host) && (
        <section className="cp-account__alternative">
          <h2>Сервисы организации</h2>
          {methods.data.github && (
            <GitHubButton
              key={organization}
              slug={organization}
              returnTo={returnTo}
              description="Войдите через GitHub, если он привязан к вашей учётной записи."
            />
          )}
          {methods.data.host && (
            <>
              <p>
                Для подтверждения личности craftPulse откроет GitLab организации
                на {methods.data.host}.
              </p>
              <Button
                view="outlined"
                size="xl"
                loading={redirecting}
                onClick={begin}
              >
                <Button.Icon>
                  <Icon data={LogoGitlab} aria-hidden="true" />
                </Button.Icon>
                Войти через GitLab
              </Button>
              <PendingStatus
                pending={redirecting}
                message="Переходим к GitLab…"
              />
            </>
          )}
        </section>
      )}
      {methods.data?.local && (
        <details className="cp-login-local" key={organization}>
          <summary>Войти с логином организации</summary>
          <div className="cp-account__stack">
            <LocalAccountForm
              key={organization}
              mode="login"
              organization={organization}
              returnTo={returnTo}
            />
            <Link
              to={
                '/recover?' +
                new URLSearchParams({
                  org: organization,
                  return_to: returnTo,
                }).toString()
              }
            >
              Восстановить доступ с резервным кодом
            </Link>
          </div>
        </details>
      )}
    </LoginShell>
  )
}
