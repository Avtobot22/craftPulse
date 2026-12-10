import { EmptyState } from '@/shared/ui'
import { formValue } from '../model/form-value'
import { Button, TextInput } from '@gravity-ui/uikit'
import { QueryClient, useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  AccountRequestError,
  acceptAccountInvitation,
  createOrganization,
  readAccountOrganizations,
  selectOrganization,
} from '../api/account'
import { accountError } from '../model/account-errors'
import {
  clearAccountIntent,
  createLoginPageUrl,
  readAccountIntent,
  rememberAccountIntent,
} from '@/shared/auth'
import { FormFeedback } from './form-feedback'
import { LoginShell } from './login-shell'
import './account-organizations.css'

export function AccountOrganizations() {
  const navigate = useNavigate()
  const [intent, setIntent] = useState(readAccountIntent)
  const [queries] = useState(() => new QueryClient())
  const organizations = useQuery(
    {
      queryKey: ['account-organizations'],
      queryFn: ({ signal }) => readAccountOrganizations(signal),
      retry: false,
    },
    queries,
  )
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [expired, setExpired] = useState(false)
  const sending = useRef(false)
  const [creating, setCreating] = useState(intent.kind === 'create')
  const requiresLogin =
    expired ||
    (organizations.error instanceof AccountRequestError &&
      organizations.error.status === 401)
  function finish() {
    clearAccountIntent()
    window.location.assign(intent.returnTo)
  }

  async function activate(action: () => Promise<void>, failure: string) {
    if (sending.current) return
    sending.current = true
    setPending(true)
    setError('')
    try {
      await action()
      finish()
    } catch (e) {
      if (
        e instanceof AccountRequestError &&
        e.status === 401 &&
        intent.kind !== 'invite'
      )
        setExpired(true)
      else setError(accountError(e, failure))
    } finally {
      sending.current = false
      setPending(false)
    }
  }
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget),
      displayName = formValue(fields, 'display_name').trim()
    if (intent.kind === 'invite') {
      await activate(
        () =>
          acceptAccountInvitation(
            intent.slug,
            intent.username,
            intent.token,
            displayName,
          ),
        'Приглашение больше не действует или этот логин занят. Попросите администратора проверить приглашение.',
      )
    } else {
      await activate(
        () =>
          createOrganization(
            formValue(fields, 'slug'),
            formValue(fields, 'organization_name').trim(),
            displayName,
          ),
        'Проверьте название и адрес организации. Если адрес занят, выберите другой.',
      )
    }
  }
  if (requiresLogin)
    return (
      <LoginShell
        title={
          intent.kind === 'invite'
            ? 'Вход по приглашению'
            : 'Войдите в учётную запись'
        }
        description={
          intent.kind === 'invite'
            ? 'Чтобы принять приглашение в организацию ' +
              intent.slug +
              ', войдите или создайте учётную запись.'
            : 'Чтобы открыть список своих организаций, войдите по подтверждённой почте.'
        }
      >
        <Button
          view="normal"
          size="xl"
          onClick={() => void navigate('/login?continue=1')}
        >
          Войти
        </Button>
        <Link to="/register?continue=1">Создать учётную запись</Link>
      </LoginShell>
    )
  if (organizations.isPending || organizations.isError)
    return (
      <LoginShell
        title="Ваши организации"
        description="Рабочие пространства, доступные вашей учётной записи."
        backTo="/login?continue=1"
      >
        {organizations.isPending ? (
          <p role="status">Загружаем организации…</p>
        ) : (
          <>
            <p role="alert">Не удалось загрузить список организаций.</p>
            <Button onClick={() => void organizations.refetch()}>
              Повторить
            </Button>
          </>
        )}
      </LoginShell>
    )
  const joining = intent.kind === 'invite'
  if (joining || (creating && organizations.data.emailVerified))
    return (
      <LoginShell
        title={joining ? 'Принять приглашение' : 'Создать организацию'}
        description={
          joining
            ? 'Подтверждение доступа к рабочему пространству.'
            : 'Название и адрес нового рабочего пространства.'
        }
        backTo="/login?continue=1"
      >
        <form onSubmit={(event) => void submit(event)}>
          <FormFeedback
            error={error}
            pending={pending}
            description={
              joining ? (
                <>
                  Организация <strong>{intent.slug}</strong>. После
                  подтверждения вы получите роль из приглашения для{' '}
                  <strong>{intent.username}</strong>.
                </>
              ) : (
                'Вы станете первым администратором и сможете пригласить коллег.'
              )
            }
          />
          {!joining && (
            <>
              <label>
                Название организации
                <TextInput
                  size="l"
                  name="organization_name"
                  autoComplete="organization"
                  controlProps={{ required: true, maxLength: 200 }}
                />
              </label>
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
                    'aria-describedby': 'account-slug-hint',
                  }}
                />
              </label>
              <p id="account-slug-hint">
                От 2 до 40 строчных латинских букв, цифр или дефисов.
              </p>
            </>
          )}
          <label>
            Ваше имя
            <TextInput
              size="l"
              name="display_name"
              autoComplete="name"
              controlProps={{ required: true, maxLength: 200 }}
            />
          </label>
          <Button view="normal" size="xl" type="submit" loading={pending}>
            {joining ? 'Принять приглашение' : 'Создать организацию'}
          </Button>
        </form>
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            const next = { kind: 'enter' as const, returnTo: intent.returnTo }
            rememberAccountIntent(next)
            setIntent(next)
            setCreating(false)
            setError('')
          }}
        >
          К списку организаций
        </Button>
      </LoginShell>
    )
  return (
    <LoginShell
      title="Ваши организации"
      description="Рабочие пространства, доступные вашей учётной записи."
      backTo="/login?continue=1"
    >
      <FormFeedback
        error={error}
        pending={pending}
        {...(organizations.data.organizations.length
          ? { description: 'Выберите рабочее пространство для входа.' }
          : {})}
      />
      {organizations.data.organizations.length === 0 && (
        <EmptyState
          title="У вас пока нет организаций"
          description="Если вас уже пригласили, откройте ссылку от администратора."
        />
      )}
      {organizations.data.organizations.length > 0 && (
        <ul className="cp-account__organizations">
          {organizations.data.organizations.map((org) => (
            <li key={org.slug}>
              <Button
                className="cp-account-choice"
                size="xl"
                disabled={pending}
                onClick={() =>
                  void activate(
                    () => selectOrganization(org.slug),
                    'Организация недоступна. Обновите список или обратитесь к администратору.',
                  )
                }
              >
                <span className="cp-account-choice__labels">
                  <span>{org.name}</span>
                  <small>{org.slug}</small>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {organizations.data.emailVerified ? (
        <Button
          view="normal"
          size="xl"
          disabled={pending}
          onClick={() => {
            setCreating(true)
            setError('')
          }}
        >
          Создать организацию
        </Button>
      ) : (
        <p>
          Чтобы создать организацию, войдите в свою организацию и добавьте почту
          в разделе «Способы входа».
        </p>
      )}
      <Link
        to={createLoginPageUrl(null, intent.returnTo)}
        onClick={clearAccountIntent}
      >
        Войти с другой учётной записью
      </Link>
    </LoginShell>
  )
}
