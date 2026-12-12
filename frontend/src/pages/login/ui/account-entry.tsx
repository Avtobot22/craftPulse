import { Key } from '@gravity-ui/icons'
import { formValue } from '../model/form-value'
import { Button, TextInput } from '@gravity-ui/uikit'
import { useRef, useState } from 'react'
import type { ReactNode, SubmitEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import {
  AccountRequestError,
  loginWithEmail,
  useAccountOptions,
} from '../api/account'
import { accountError, githubError } from '../model/account-errors'
import {
  clearAccountIntent,
  continuation,
  createLoginPageUrl,
  isOrganizationSlug,
  entryIntent,
  invitationFromLink,
  rememberAccountIntent,
} from '@/shared/auth'
import { FormFeedback } from './form-feedback'
import { LoginModes } from './login-modes'
import { LoginShell } from './login-shell'
import { EmailFlow } from './email-flow'
import { LocalAccountForm } from './local-account-form'

export function EmailLogin({
  onSuccess,
  organization,
  children,
  description,
}: {
  onSuccess: () => void
  organization?: string
  children?: ReactNode
  description?: ReactNode
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const sending = useRef(false)

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const fields = new FormData(event.currentTarget)
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await loginWithEmail(
        formValue(fields, 'email').trim(),
        formValue(fields, 'email_password'),
        organization,
      )
      onSuccess()
    } catch (e) {
      if (organization && e instanceof AccountRequestError && e.status === 403)
        setError(
          'Откройте ссылку из приглашения или попросите её у администратора.',
        )
      else setError(accountError(e, 'Проверьте электронную почту и пароль.'))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <form className="cp-login-form" onSubmit={(event) => void submit(event)}>
      <FormFeedback description={description} error={error} pending={busy} />
      <label>
        Электронная почта
        <TextInput
          name="email"
          size="l"
          type="email"
          autoComplete="username"
          controlProps={{ required: true }}
        />
      </label>
      <label>
        {organization ? 'Пароль учётной записи по email' : 'Пароль'}
        <TextInput
          name="email_password"
          size="l"
          type="password"
          autoComplete="current-password"
          controlProps={{ required: true }}
        />
      </label>
      <div className="cp-login-submit">
        <Button view="normal" size="xl" type="submit" loading={busy}>
          Войти по email
        </Button>
        {children}
      </div>
    </form>
  )
}

export function AccountEntry({
  mode,
}: {
  mode: 'login' | 'register' | 'join' | 'recover'
}) {
  const [params] = useSearchParams(),
    navigate = useNavigate(),
    location = useLocation()
  const options = useAccountOptions(mode !== 'login')
  const recoveryOrg = params.get('organization')
  const intent = entryIntent(
    params,
    mode === 'register' && params.get('create') === '1' ? 'create' : 'enter',
  )
  const githubMessage = githubError(params.get('github_error'))
  const login = continuation('/login', params)
  const registerOrganization = continuation(
    '/register',
    new URLSearchParams({ return_to: intent.returnTo }),
  )
  const create =
    registerOrganization +
    (registerOrganization.includes('?') ? '&' : '?') +
    'create=1'
  const complete = () => {
    if (mode === 'recover' && isOrganizationSlug(recoveryOrg)) {
      void navigate(
        createLoginPageUrl(recoveryOrg, intent.returnTo) + '&recovered=1',
        { replace: true },
      )
      return
    }
    rememberAccountIntent(intent)
    void navigate('/account/choose', { replace: true })
  }
  const status = options.isPending ? (
    <p role="status">Загружаем способы входа…</p>
  ) : options.isError ? (
    <div role="alert">
      Не удалось загрузить способы входа.{' '}
      <Button type="button" onClick={() => void options.refetch()}>
        Повторить
      </Button>
    </div>
  ) : null
  if (mode === 'login')
    return (
      <LoginShell
        title="Вход"
        description={
          intent.kind === 'invite' ? (
            <>
              Войдите по почте, чтобы принять приглашение в организацию{' '}
              <strong>{intent.slug}</strong>.
            </>
          ) : intent.kind === 'create' ? (
            'Войдите по почте, и вы сможете создать организацию и стать её первым администратором.'
          ) : (
            'Войдите в личный аккаунт, чтобы выбрать свою организацию.'
          )
        }
        {...(intent.kind === 'invite'
          ? { backTo: '/account/choose' }
          : intent.kind === 'create'
            ? { backTo: create }
            : {})}
      >
        {githubMessage && <p role="alert">{githubMessage}</p>}
        <EmailLogin onSuccess={complete}>
          <div className="cp-login-actions">
            <Link to={continuation('/recover', params)}>Забыли пароль?</Link>
            <Link
              to={
                intent.kind === 'enter'
                  ? continuation('/register', params)
                  : '/register?continue=1'
              }
              onClick={() => rememberAccountIntent(intent)}
            >
              Создать учётную запись
            </Link>
          </div>
        </EmailLogin>
        {intent.kind === 'enter' && (
          <LoginModes mode="account" returnTo={intent.returnTo} />
        )}
      </LoginShell>
    )
  if (mode === 'recover') {
    const localOrg = params.get('org') ?? recoveryOrg
    const backTo = isOrganizationSlug(localOrg)
      ? createLoginPageUrl(localOrg, intent.returnTo)
      : login
    const codeRecovery = new URLSearchParams(params)
    codeRecovery.set('method', 'code')
    const emailRecovery = new URLSearchParams(codeRecovery)
    emailRecovery.delete('method')

    if (
      params.has('org') ||
      params.get('method') === 'code' ||
      (options.data && !options.data.email)
    )
      return (
        <LocalAccountForm
          mode="recover"
          returnTo={intent.returnTo}
          backTo={
            params.get('method') === 'code' &&
            options.data?.email &&
            !params.has('org')
              ? '/recover' +
                (emailRecovery.size ? '?' + emailRecovery.toString() : '')
              : backTo
          }
          {...(isOrganizationSlug(recoveryOrg)
            ? { organization: recoveryOrg }
            : {})}
        />
      )
    return (
      <LoginShell
        title="Восстановить доступ"
        backTo={backTo}
        icon={Key}
        description="Задайте новый пароль для существующей учётной записи."
      >
        {options.data?.email && (
          <EmailFlow
            purpose="reset"
            description="Запросите код на подтверждённую почту учётной записи, чтобы задать новый пароль."
            onComplete={complete}
          />
        )}
        {status}
        <Link to={'/recover?' + codeRecovery.toString()}>
          Восстановить доступ с резервным кодом
        </Link>
      </LoginShell>
    )
  }
  if (mode === 'join') {
    const invitation = invitationFromLink(params, location.hash)
    if (invitation?.kind !== 'invite')
      return (
        <LoginShell
          title="Проверьте приглашение"
          backTo={login}
          description={
            <span role="alert">
              Откройте полную ссылку, которую вам передал администратор.
            </span>
          }
        >
          <Link to="/login">Перейти ко входу</Link>
        </LoginShell>
      )
    if (options.isPending)
      return (
        <LoginShell
          title="Принять приглашение"
          backTo={login}
          description={null}
        >
          {status}
        </LoginShell>
      )
    if (options.data?.localRegistration)
      return (
        <LoginShell
          title="Принять приглашение"
          backTo={login}
          description="Подтверждение почты временно выключено."
        >
          <LocalAccountForm
            mode="join"
            invitation={invitation}
            organization={invitation.slug}
            returnTo={invitation.returnTo}
          />
          <Link
            to="/login?continue=1"
            onClick={() => rememberAccountIntent(invitation)}
          >
            Войти с существующей учётной записью
          </Link>
        </LoginShell>
      )
    return (
      <LoginShell
        title="Принять приглашение"
        backTo={login}
        description="Подтверждение доступа к рабочему пространству по приглашению."
      >
        <p>
          Вас пригласили в организацию <strong>{invitation.slug}</strong> под
          логином <strong>{invitation.username}</strong>. Роль уже выбрал
          администратор.
        </p>
        <Button
          view="normal"
          size="xl"
          onClick={() => {
            rememberAccountIntent(invitation)
            void navigate('/account/choose', { replace: true })
          }}
        >
          Продолжить с учётной записью
        </Button>
        <Link to="/login" onClick={clearAccountIntent}>
          Перейти ко входу
        </Link>
      </LoginShell>
    )
  }
  return (
    <LoginShell
      backTo={
        intent.kind === 'create'
          ? createLoginPageUrl(null, intent.returnTo) + '&choose=1'
          : login
      }
      title={
        intent.kind === 'create'
          ? 'Создать организацию'
          : 'Создать учётную запись'
      }
      description={
        intent.kind === 'create'
          ? 'Первый шаг к созданию рабочего пространства.'
          : options.data?.localRegistration
            ? 'Регистрация с логином организации.'
            : 'Регистрация с подтверждением адреса электронной почты.'
      }
    >
      {intent.kind === 'create' && (
        <div className="cp-account__alternative cp-account__alternative--first">
          <h2>Уже есть учётная запись?</h2>
          <p>
            Войдите по почте. Затем укажите название организации и станьте её
            первым администратором.
          </p>
          <Link
            to="/login?continue=1"
            onClick={() => rememberAccountIntent(intent)}
          >
            Войти и продолжить
          </Link>
        </div>
      )}
      <div className="cp-account__stack">
        {intent.kind === 'create' && <h2>Новая учётная запись</h2>}
        {options.data?.localRegistration &&
          (intent.kind === 'invite' ? (
            <LocalAccountForm
              mode="join"
              invitation={intent}
              organization={intent.slug}
              returnTo={intent.returnTo}
            />
          ) : (
            <LocalAccountForm mode="register" returnTo={intent.returnTo} />
          ))}
        {options.data &&
          (options.data.email || options.data.localRegistration) && (
            <fieldset
              disabled={options.data.localRegistration}
              className="cp-email-registration"
            >
              <legend>
                Подтверждение почты
                {options.data.localRegistration && ' · временно выключено'}
              </legend>
              <EmailFlow
                purpose="register"
                description={
                  options.data.localRegistration
                    ? 'Отправка кодов возобновится после восстановления почтового сервиса.'
                    : intent.kind === 'invite'
                      ? 'Подтвердите почту, чтобы принять приглашение.'
                      : 'Укажите почту. Мы отправим код подтверждения, после которого вы зададите пароль.'
                }
                onComplete={complete}
              />
            </fieldset>
          )}
        {options.data &&
          !options.data.email &&
          !options.data.localRegistration && (
            <p role="status">
              Регистрация временно недоступна. Администратор установки может
              настроить отправку писем с кодом.
            </p>
          )}
        {status}
      </div>
      {intent.kind !== 'create' && (
        <Link
          to="/login?continue=1"
          onClick={() => rememberAccountIntent(intent)}
        >
          Уже есть учётная запись? Войти
        </Link>
      )}
    </LoginShell>
  )
}
