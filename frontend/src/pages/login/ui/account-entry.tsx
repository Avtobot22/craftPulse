import { Key } from '@gravity-ui/icons'
import { formValue } from '../model/form-value'
import { Button, TextInput } from '@gravity-ui/uikit'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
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
  safeReturnTo,
  isOrganizationSlug,
  entryIntent,
  invitationFromLink,
  rememberAccountIntent,
} from '@/shared/auth'
import { AccountShell, PendingStatus } from '@/shared/ui'
import { EmailFlow } from './email-flow'
import { LocalAccountForm } from './local-account-form'

import './account-entry-layout.css'

export function EmailLogin({
  onSuccess,
  organization,
}: {
  onSuccess: () => void
  organization?: string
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
          'У этой учётной записи нет доступа к организации ' +
            organization +
            '. Откройте ссылку из приглашения или попросите её у администратора.',
        )
      else setError(accountError(e, 'Проверьте электронную почту и пароль.'))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)}>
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
      {error && <p role="alert">{error}</p>}
      <Button view="contrast" size="xl" type="submit" loading={busy}>
        Войти по email
      </Button>
      <PendingStatus pending={busy} />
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
  const options = useAccountOptions(mode === 'register' || mode === 'recover')
  const recoveryOrg = params.get('organization')
  const intent = entryIntent(
    params,
    mode === 'register' && params.get('create') === '1' ? 'create' : 'enter',
  )
  const githubMessage = githubError(params.get('github_error'))
  const orgLogin =
    createLoginPageUrl(null, safeReturnTo(params.get('return_to'))) +
    '&choose=1'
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
      <AccountShell title="Вход">
        {githubMessage && <p role="alert">{githubMessage}</p>}
        {intent.kind === 'invite' ? (
          <p>
            Войдите по почте, чтобы принять приглашение в организацию{' '}
            <strong>{intent.slug}</strong>.
          </p>
        ) : intent.kind === 'create' ? (
          <p>
            Войдите по почте, и вы сможете создать организацию и стать её первым
            администратором.
          </p>
        ) : (
          <p>
            Войдите по подтверждённой почте, чтобы выбрать свою организацию.
          </p>
        )}
        <EmailLogin onSuccess={complete} />
        <Link to={continuation('/recover', params)}>Забыли пароль?</Link>
        {intent.kind === 'enter' ? (
          <div className="cp-account__alternative">
            <h2>Рабочее пространство</h2>
            <Button component={Link} to={orgLogin} role="link" view="outlined">
              Войти по адресу организации
            </Button>
            <Link to="/register?create=1">Создать организацию</Link>
          </div>
        ) : (
          <Link
            to="/register?continue=1"
            onClick={() => rememberAccountIntent(intent)}
          >
            Создать учётную запись
          </Link>
        )}
      </AccountShell>
    )
  if (mode === 'recover') {
    if (
      params.has('org') ||
      params.get('method') === 'code' ||
      (options.data && !options.data.email)
    )
      return (
        <LocalAccountForm
          mode="recover"
          {...(isOrganizationSlug(recoveryOrg)
            ? { organization: recoveryOrg }
            : {})}
        />
      )
    return (
      <AccountShell
        title="Восстановить доступ"
        icon={<Key width={27} height={27} />}
      >
        {options.data?.email && (
          <>
            <p>
              Запросите код на подтверждённую почту учётной записи, чтобы задать
              новый пароль.
            </p>
            <EmailFlow purpose="reset" onComplete={complete} />
          </>
        )}
        {status}
        <Link to="/recover?method=code">
          Восстановить доступ с резервным кодом
        </Link>
        <Link
          to={
            isOrganizationSlug(recoveryOrg)
              ? createLoginPageUrl(recoveryOrg, intent.returnTo)
              : continuation('/login', params)
          }
        >
          Перейти ко входу
        </Link>
      </AccountShell>
    )
  }
  if (mode === 'join') {
    const invitation = invitationFromLink(params, location.hash)
    if (invitation?.kind !== 'invite')
      return (
        <AccountShell title="Проверьте приглашение">
          <p role="alert">
            Откройте полную ссылку, которую вам передал администратор.
          </p>
          <Link to="/login">Перейти ко входу</Link>
        </AccountShell>
      )
    return (
      <AccountShell title="Принять приглашение">
        <p>
          Вас пригласили в организацию <strong>{invitation.slug}</strong> под
          логином <strong>{invitation.username}</strong>. Роль уже выбрал
          администратор.
        </p>
        <Button
          view="contrast"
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
      </AccountShell>
    )
  }
  return (
    <AccountShell
      title={
        intent.kind === 'create'
          ? 'Создать организацию'
          : 'Создать учётную запись'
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
        <p>
          {intent.kind === 'invite'
            ? 'Подтвердите почту, чтобы принять приглашение.'
            : 'Укажите почту. Мы отправим код подтверждения, после которого вы зададите пароль.'}
        </p>
        {options.data?.email && (
          <EmailFlow purpose="register" onComplete={complete} />
        )}
        {options.data && !options.data.email && (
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
    </AccountShell>
  )
}
