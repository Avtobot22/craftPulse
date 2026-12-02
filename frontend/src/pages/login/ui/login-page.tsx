import { Button, TextInput } from '@gravity-ui/uikit'
import { QueryClient, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import {
  createLoginPageUrl,
  isOrganizationSlug,
  navigateToLogin,
  safeReturnTo,
} from '@/shared/auth'
import type { SessionController } from '@/shared/auth'
import { loginErrorMessage } from '../model/login-errors'
import { AccountShell } from './account-shell'
import { LocalAccountForm } from './local-account-form'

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
  return { local: data.local, host: data.sso_host }
}

export function LoginPage({ session }: { session: SessionController }) {
  const { orgSlug } = useParams<'orgSlug'>()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const organization =
    orgSlug ?? (params.has('choose') ? null : session.getLoginOrganization())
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
  const [publicQueries] = useState(() => new QueryClient())
  const methods = useQuery(
    {
      queryKey: ['public-login-methods', organization],
      queryFn: ({ signal }) => readMethods(organization ?? '', signal),
      enabled: valid && !error,
      retry: false,
    },
    publicQueries,
  )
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
          <Button view="action" size="xl" loading={redirecting} onClick={begin}>
            {error.action}
          </Button>
        )}
        <Button
          size="xl"
          onClick={() => void navigate(choose, { replace: true })}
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
  if (!organization)
    return (
      <AccountShell title="Вход">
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
              placeholder="Например, design-team"
              controlProps={{
                required: true,
                pattern: '[a-z0-9\\-]{2,40}',
                maxLength: 40,
              }}
            />
          </label>
          <Button view="action" size="xl" type="submit">
            Продолжить
          </Button>
        </form>
        <a href="/register">Создать организацию</a>
        <a href="/recover">Восстановить доступ с резервным кодом</a>
      </AccountShell>
    )
  if (!valid || methods.data === null)
    return (
      <AccountShell title="Проверьте адрес организации">
        <p>
          По этой ссылке вход не настроен. Уточните адрес у администратора или
          введите другой.
        </p>
        <Button href={choose} view="action" size="xl">
          Указать другой адрес
        </Button>
      </AccountShell>
    )
  return (
    <AccountShell title="Вход">
      <p>
        Организация <strong>{organization}</strong>
      </p>
      {methods.isPending && <p role="status">Проверяем способы входа…</p>}
      {methods.isError && (
        <>
          <p role="alert">Не удалось загрузить способы входа.</p>
          <Button onClick={() => void methods.refetch()}>Повторить</Button>
        </>
      )}
      {methods.data?.local && (
        <>
          <LocalAccountForm
            mode="login"
            organization={organization}
            returnTo={returnTo}
          />
          <a href={'/recover?org=' + encodeURIComponent(organization)}>
            Восстановить доступ с резервным кодом
          </a>
        </>
      )}
      {methods.data?.host && (
        <>
          <p>
            Для подтверждения личности craftPulse откроет GitLab организации на{' '}
            {methods.data.host}. После входа вы вернётесь в craftPulse.
          </p>
          <Button view="action" size="xl" loading={redirecting} onClick={begin}>
            Войти через GitLab
          </Button>
          <span role="status">
            {redirecting ? 'Переходим к провайдеру входа' : ''}
          </span>
        </>
      )}
      {methods.data && !methods.data.local && !methods.data.host && (
        <p>Вход ещё не настроен. Обратитесь к администратору организации.</p>
      )}
      <a href={choose}>Указать другую организацию</a>
    </AccountShell>
  )
}
