import { Key } from '@gravity-ui/icons'
import { Button, Checkbox, TextInput } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { useBlocker, useNavigate, useSearchParams } from 'react-router'
import {
  clearAccountIntent,
  createLoginPageUrl,
  safeReturnTo,
} from '@/shared/auth'
import { FormFeedback } from './form-feedback'
import { LoginShell } from './login-shell'

type Mode = 'recover' | 'login' | 'register' | 'join'
const endpoint = {
  register: 'organizations',
  join: 'enrollments',
  recover: 'recovery',
  login: 'local',
}
const actions = {
  register: 'Создать организацию',
  join: 'Принять приглашение',
  recover: 'Сменить пароль',
  login: 'Войти с паролем',
}

export function LocalAccountForm({
  mode,
  organization,
  returnTo,
  backTo,
  invitation,
}: {
  invitation?: { username: string; token: string }
  mode: Mode
  organization?: string
  returnTo?: string
  backTo?: string
}) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const slug = organization ?? params.get('org') ?? ''
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [codeSaved, setCodeSaved] = useState(false)
  const [resultSlug, setResultSlug] = useState('')
  const sending = useRef(false)
  const enrolling = mode === 'register' || mode === 'join'
  const codeNeedsSaving = code !== '' && !codeSaved
  const navigationLocked = (mode !== 'login' && busy) || codeNeedsSaving
  const blocker = useBlocker(navigationLocked)

  useEffect(() => {
    if (!codeNeedsSaving && blocker.state === 'blocked') blocker.reset()
  }, [blocker, codeNeedsSaving])

  useEffect(() => {
    if (!navigationLocked) return

    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload)
    }
  }, [navigationLocked])

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const values = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    )
    setError('')
    sending.current = true
    setBusy(true)
    try {
      const response = await fetch('/api/v1/session/' + endpoint[mode], {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'join' ? { ...values, token: invitation?.token } : values,
        ),
        cache: 'no-store',
      })
      if (!response.ok) {
        if (response.status === 409 && enrolling)
          throw new Error('Адрес организации или логин уже занят.')
        if (response.status === 401 && mode === 'join')
          throw new Error(
            'Приглашение недействительно или истекло. Запросите новое у администратора.',
          )
        if (response.status === 401 && mode === 'recover')
          throw new Error('Проверьте адрес организации, логин и резервный код.')
        if (response.status === 401)
          throw new Error('Проверьте адрес организации, логин и пароль.')
        if (response.status === 422)
          throw new Error(
            'Проверьте введённые данные. Пароль должен занимать от 12 до 72 байт.',
          )
        if (response.status === 403)
          throw new Error(
            'Доступ закрыт. Обратитесь к администратору организации.',
          )
        if (response.status === 429)
          throw new Error('Слишком много попыток. Попробуйте через минуту.')
        throw new Error(
          'Не удалось связаться с craftPulse. Попробуйте ещё раз.',
        )
      }
      if (mode === 'login') {
        clearAccountIntent()
        window.location.assign(safeReturnTo(returnTo))
        return
      }
      const data: unknown = await response.json()
      if (
        !data ||
        typeof data !== 'object' ||
        !('recovery_code' in data) ||
        typeof data.recovery_code !== 'string'
      )
        throw new Error('Сервер не вернул резервный код.')
      setResultSlug(typeof values.slug === 'string' ? values.slug : '')
      setCode(data.recovery_code)
    } catch (err) {
      setError(
        err instanceof TypeError
          ? 'Не удалось связаться с craftPulse. Проверьте соединение и повторите.'
          : err instanceof Error
            ? err.message
            : 'Не удалось сохранить данные.',
      )
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  if (code) {
    const login = createLoginPageUrl(resultSlug, returnTo)
    const confirmation = (
      <>
        <p aria-live="polite">
          {blocker.state === 'blocked' && codeNeedsSaving
            ? 'Сначала сохраните резервный код и отметьте это ниже.'
            : 'Сохраните одноразовый резервный код в менеджере паролей.'}{' '}
          Он понадобится для восстановления доступа к организации{' '}
          <strong>{resultSlug}</strong>.
        </p>
        <label>
          Резервный код
          <TextInput
            size="l"
            readOnly
            type={revealed ? 'text' : 'password'}
            value={code}
          />
        </label>
        <Button
          onClick={() => {
            setRevealed(!revealed)
          }}
        >
          {revealed ? 'Скрыть код' : 'Показать код'}
        </Button>
        <Checkbox
          className="cp-login-recovery-confirmation"
          checked={codeSaved}
          onUpdate={setCodeSaved}
        >
          Я сохранил резервный код
        </Checkbox>
        <Button
          disabled={!codeSaved}
          onClick={() => {
            if (enrolling) {
              clearAccountIntent()
              window.location.assign(safeReturnTo(returnTo))
              return
            }
            void navigate(login)
          }}
          view="normal"
          size="xl"
        >
          {enrolling ? 'Открыть организацию' : 'Перейти ко входу'}
        </Button>
      </>
    )
    if (enrolling) return confirmation
    return (
      <LoginShell
        title="Пароль изменён"
        backTo={login}
        description="Обновление доступа к учётной записи организации."
        icon={Key}
      >
        {confirmation}
      </LoginShell>
    )
  }
  const form = (
    <form
      onSubmit={(event) => {
        void submit(event)
      }}
    >
      <FormFeedback
        error={error}
        pending={busy}
        {...(mode === 'recover'
          ? { message: 'Меняем пароль. Дождитесь нового резервного кода.' }
          : {})}
        description={
          mode === 'recover'
            ? 'Введите код, который вы сохранили при создании учётной записи, и выберите новый пароль.'
            : enrolling
              ? 'Для следующего входа используйте адрес организации, логин и пароль.'
              : 'Используйте логин, который вы получили от администратора организации.'
        }
      />
      <label>
        Адрес организации
        <TextInput
          size="l"
          name="slug"
          defaultValue={slug}
          readOnly={mode === 'login' || mode === 'join'}
          controlProps={{
            required: true,
            pattern: '[a-z0-9\\-]{2,40}',
            maxLength: 40,
          }}
        />
      </label>
      <label>
        Логин
        <TextInput
          size="l"
          name="username"
          defaultValue={invitation?.username ?? ''}
          readOnly={mode === 'join'}
          autoComplete="username"
          controlProps={{
            required: true,
            minLength: 2,
            maxLength: 64,
            pattern: '[a-z0-9][a-z0-9._\\-]{1,63}',
          }}
        />
      </label>
      {mode === 'register' && (
        <label>
          Название организации
          <TextInput
            size="l"
            name="organization_name"
            controlProps={{ required: true, maxLength: 200 }}
          />
        </label>
      )}
      {enrolling && (
        <label>
          Ваше имя
          <TextInput
            size="l"
            name="display_name"
            autoComplete="name"
            controlProps={{ required: true, maxLength: 200 }}
          />
        </label>
      )}
      {mode === 'recover' && (
        <label>
          Одноразовый резервный код
          <TextInput
            size="l"
            name="recovery_code"
            type="password"
            autoComplete="off"
            controlProps={{ required: true, minLength: 43, maxLength: 43 }}
          />
        </label>
      )}
      <label>
        {mode === 'recover' ? 'Новый пароль' : 'Пароль'}
        <TextInput
          size="l"
          name="password"
          type="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          controlProps={{ required: true, minLength: 12, maxLength: 72 }}
        />
      </label>
      {mode !== 'login' && <p>Используйте пароль длиной от 12 символов.</p>}
      <Button view="normal" size="xl" type="submit" loading={busy}>
        {actions[mode]}
      </Button>
    </form>
  )
  if (mode === 'login' || enrolling) return form
  return (
    <LoginShell
      title="Восстановить доступ"
      backTo={backTo ?? createLoginPageUrl(slug, returnTo)}
      icon={Key}
      description="Восстановление пароля по резервному коду организации."
    >
      {form}
    </LoginShell>
  )
}
