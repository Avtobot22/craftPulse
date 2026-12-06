import { LogoGitlab } from '@gravity-ui/icons'
import { Button, Icon, TextInput } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import {
  createLoginPageUrl,
  isOrganizationSlug,
  navigateToLogin,
  safeReturnTo,
} from '@/shared/auth'
import type { SessionController } from '@/shared/auth'
import { loginErrorMessage } from '../model/login-errors'
import { AccountShell, PendingStatus } from '@/shared/ui'
import { clearAccountIntent } from '@/shared/auth'
import { useOrganizationMethods } from '../api/account'
import { githubError } from '../model/account-errors'
import { GitHubButton } from './github-button'
import { AccountEntry, EmailLogin } from './account-entry'
import { LocalAccountForm } from './local-account-form'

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
  const choose = createLoginPageUrl(null, returnTo) + '&choose=1'
  if (error)
    return (
      <AccountShell title="Не удалось войти">
        <div role="alert">
          {error.title && <strong>{error.title}</strong>}
          <p>{error.message}</p>
        </div>
        {error.retry && valid && (
          <>
            <Button view="contrast" loading={redirecting} onClick={begin}>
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
      </AccountShell>
    )
  if (!organization && !params.has('choose'))
    return <AccountEntry mode="login" />
  if (!organization)
    return (
      <AccountShell title="Войти в организацию">
        <p>
          Введите короткий адрес своей организации. Он указан в ссылке для входа
          после /o/.
        </p>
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
              defaultValue={session.getLoginOrganization() ?? ''}
              placeholder="Например, design-team"
              controlProps={{
                required: true,
                pattern: '[a-z0-9\\-]{2,40}',
                maxLength: 40,
              }}
            />
          </label>
          <Button view="contrast" size="xl" type="submit">
            Продолжить
          </Button>
        </form>
        <div className="cp-account__alternative">
          <h2>Не помните адрес?</h2>
          <p>Войдите по почте, чтобы увидеть свои организации.</p>
          <Link to={createLoginPageUrl(null, returnTo)}>Войти по email</Link>
        </div>
      </AccountShell>
    )
  if (!valid || methods.data === null)
    return (
      <AccountShell title="Проверьте адрес организации">
        <p>
          По этой ссылке вход не настроен. Уточните адрес у администратора или
          введите другой.
        </p>
        <Button href={choose} view="contrast" size="xl">
          Указать другой адрес
        </Button>
      </AccountShell>
    )
  return (
    <AccountShell title="Вход">
      <p>
        Организация <strong>{organization}</strong>
      </p>
      {githubMessage && <p role="alert">{githubMessage}</p>}
      {params.get('recovered') === '1' && (
        <p role="status">
          Пароль изменён. Войдите в организацию с новым паролем.
        </p>
      )}
      {methods.isPending && <p role="status">Проверяем способы входа…</p>}
      {methods.isError && (
        <>
          <p role="alert">Не удалось загрузить способы входа.</p>
          <Button onClick={() => void methods.refetch()}>Повторить</Button>
        </>
      )}
      {methods.data && (
        <section className="cp-account__stack">
          <h2>Почта и пароль</h2>
          <EmailLogin
            organization={organization}
            onSuccess={() => {
              clearAccountIntent()
              window.location.assign(returnTo)
            }}
          />
          <a
            href={
              '/recover?' +
              new URLSearchParams({
                organization,
                return_to: returnTo,
              }).toString()
            }
          >
            Забыли пароль?
          </a>
        </section>
      )}
      {methods.data && (methods.data.github || methods.data.host) && (
        <section className="cp-account__alternative">
          <h2>Сервисы организации</h2>
          {methods.data.github && <GitHubButton slug={organization} />}
          {methods.data.host && (
            <>
              <p>
                Для подтверждения личности craftPulse откроет GitLab организации
                на {methods.data.host}. После входа вы вернётесь в craftPulse.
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
              <span className="cp-pending-status" role="status">
                {redirecting ? 'Переходим к провайдеру входа' : ''}
              </span>
            </>
          )}
        </section>
      )}
      {methods.data?.local && (
        <section className="cp-account__alternative">
          <h2>Логин организации</h2>
          <LocalAccountForm
            mode="login"
            organization={organization}
            returnTo={returnTo}
          />
          <a href={'/recover?org=' + encodeURIComponent(organization)}>
            Восстановить доступ с резервным кодом
          </a>
        </section>
      )}
      <a href={choose}>Указать другую организацию</a>
    </AccountShell>
  )
}
