import { Button, TextInput } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { useSearchParams } from 'react-router'
import { createLoginPageUrl, safeReturnTo } from '@/shared/auth'
import { AccountShell } from './account-shell'

type Mode = 'register' | 'join' | 'recover' | 'login'
const endpoint = {
  register: 'organizations',
  join: 'enrollments',
  recover: 'recovery',
  login: 'local',
}
const titles = {
  register: 'Создать организацию',
  join: 'Принять приглашение',
  recover: 'Восстановить доступ',
  login: 'Войти',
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
}: {
  mode: Mode
  organization?: string
  returnTo?: string
}) {
  const [params] = useSearchParams()
  const slug = organization ?? params.get('org') ?? ''
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [resultSlug, setResultSlug] = useState('')
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    )
    if (mode === 'join')
      values.token =
        new URLSearchParams(location.hash.slice(1)).get('token') ?? ''
    setError('')
    setBusy(true)
    try {
      const response = await fetch('/api/v1/session/' + endpoint[mode], {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
        cache: 'no-store',
      })
      if (!response.ok) {
        if (response.status === 401 && mode === 'join')
          throw new Error(
            'Ссылка использована, заменена или просрочена. Попросите администратора создать новое приглашение.',
          )
        if (response.status === 401 && mode === 'recover')
          throw new Error('Проверьте адрес организации, логин и резервный код.')
        if (response.status === 401)
          throw new Error('Проверьте адрес организации, логин и пароль.')
        if (response.status === 409)
          throw new Error(
            mode === 'register'
              ? 'Этот адрес организации занят. Выберите другой адрес или войдите.'
              : 'Этот логин уже используется в организации.',
          )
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
      if (mode === 'join')
        window.history.replaceState(
          null,
          '',
          location.pathname + location.search,
        )
    } catch (err) {
      setError(
        err instanceof TypeError
          ? 'Не удалось связаться с craftPulse. Проверьте соединение и повторите.'
          : err instanceof Error
            ? err.message
            : 'Не удалось сохранить данные.',
      )
    } finally {
      setBusy(false)
    }
  }
  if (code)
    return (
      <AccountShell
        title={mode === 'recover' ? 'Пароль изменён' : 'Доступ открыт'}
      >
        <p>
          Сохраните одноразовый резервный код в менеджере паролей. Он
          понадобится для восстановления доступа к организации{' '}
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
        <Button
          href={mode === 'recover' ? createLoginPageUrl(resultSlug) : '/'}
          view="action"
          size="xl"
        >
          {mode === 'recover'
            ? 'Перейти ко входу'
            : 'Открыть рабочее пространство'}
        </Button>
      </AccountShell>
    )
  const form = (
    <form
      onSubmit={(event) => {
        void submit(event)
      }}
    >
      {mode === 'register' && (
        <label>
          Название организации
          <TextInput
            size="l"
            name="organization_name"
            autoComplete="organization"
            controlProps={{ required: true, maxLength: 200 }}
          />
        </label>
      )}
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
      {mode === 'register' && (
        <p>
          От 2 до 40 строчных латинских букв, цифр или дефисов. Коллеги будут
          входить по адресу /o/ваша-команда.
        </p>
      )}
      {(mode === 'join' || mode === 'register') && (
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
      <label>
        Логин
        <TextInput
          size="l"
          name="username"
          autoComplete="username"
          defaultValue={mode === 'join' ? (params.get('user') ?? '') : ''}
          readOnly={mode === 'join'}
          controlProps={{
            required: true,
            minLength: 2,
            maxLength: 64,
            pattern: '[a-z0-9][a-z0-9._\\-]{1,63}',
          }}
        />
      </label>
      {(mode === 'register' || mode === 'join') && (
        <p>
          Для логина используйте строчные латинские буквы и цифры. Также
          подходят точка, дефис и знак подчёркивания.
        </p>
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
      {error && <p role="alert">{error}</p>}
      <Button view="action" size="xl" type="submit" loading={busy}>
        {actions[mode]}
      </Button>
    </form>
  )
  if (mode === 'login') return form
  return (
    <AccountShell title={titles[mode]}>
      {mode === 'register' && (
        <p>
          Вы станете первым администратором и сможете пригласить коллег.
          Источники данных подключаются после регистрации.
        </p>
      )}
      {mode === 'join' && (
        <p>
          Создайте пароль для входа в организацию {slug}. Роль уже указал
          администратор в приглашении.
        </p>
      )}
      {mode === 'recover' && (
        <p>
          Введите код, который вы сохранили при создании учётной записи, и
          выберите новый пароль.
        </p>
      )}
      {form}
      <a href="/login">Перейти ко входу</a>
    </AccountShell>
  )
}
