import { formValue } from '../model/form-value'
import { Button, TextInput } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { requestEmailCode, verifyEmail } from '../api/account'
import type { EmailPurpose } from '../api/account'
import { accountError } from '../model/account-errors'

export function EmailFlow({
  purpose,
  onComplete,
}: {
  purpose: EmailPurpose
  onComplete: () => void
}) {
  const [email, setEmail] = useState('')
  const [challenge, setChallenge] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [resent, setResent] = useState(false)
  const codeField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (challenge) codeField.current?.focus()
  }, [challenge])
  const reset = purpose === 'reset'
  async function send() {
    if (busy) return
    setBusy(true)
    setError('')
    setResent(false)
    try {
      const next = await requestEmailCode(email.trim(), purpose)
      setResent(Boolean(challenge))
      setChallenge(next)
    } catch (e) {
      setError(
        accountError(
          e,
          'Не удалось отправить код. Проверьте адрес электронной почты.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  async function verify(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const password = formValue(fields, 'password')
    const length = new TextEncoder().encode(password).length
    if (length < 12 || length > 72) {
      setError(
        'Пароль должен занимать от 12 до 72 байт. Латинские буквы и цифры занимают по одному байту.',
      )
      return
    }
    setBusy(true)
    setError('')
    try {
      await verifyEmail(challenge, formValue(fields, 'code').trim(), password)
      onComplete()
    } catch (e) {
      setError(
        accountError(
          e,
          purpose === 'link'
            ? 'Проверьте код из письма. Если вы уже входите по этой почте, введите её действующий пароль.'
            : 'Проверьте код из письма и пароль. Если код истёк, запросите новый.',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  if (!challenge)
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <label>
          Электронная почта
          <TextInput
            size="l"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onUpdate={setEmail}
            controlProps={{ required: true }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button view="action" size="xl" type="submit" loading={busy}>
          Получить код на почту
        </Button>
      </form>
    )
  return (
    <div className="cp-account__stack">
      <p role="status">
        {resent ? 'Новый код запрошен. ' : ''}
        {reset
          ? 'Если для этого адреса доступно восстановление, письмо придёт на '
          : 'Код подтверждения отправлен на '}
        <strong>{email}</strong>.
      </p>
      <form onSubmit={(event) => void verify(event)}>
        <label>
          Код из письма
          <TextInput
            size="l"
            key={challenge}
            controlRef={codeField}
            name="code"
            autoComplete="one-time-code"
            controlProps={{
              required: true,
              inputMode: 'numeric',
              pattern: '[0-9]{8}',
              maxLength: 8,
              title: '8 цифр из письма',
            }}
          />
        </label>
        <label>
          {reset ? 'Новый пароль' : 'Пароль для входа'}
          <TextInput
            size="l"
            name="password"
            type="password"
            autoComplete={
              purpose === 'link' ? 'current-password' : 'new-password'
            }
            controlProps={{
              required: true,

              maxLength: 72,
              'aria-describedby': 'account-password-hint',
            }}
          />
        </label>
        <p id="account-password-hint">
          {purpose === 'link' &&
            'Если вы уже входите в craftPulse по этому адресу, введите действующий пароль. Для нового адреса придумайте пароль. '}
          От 12 до 72 байт. Латинские буквы и цифры занимают по одному байту.
        </p>
        {error && <p role="alert">{error}</p>}
        <Button view="action" size="xl" type="submit" loading={busy}>
          {reset
            ? 'Сохранить новый пароль'
            : purpose === 'link'
              ? 'Подключить вход по почте'
              : 'Подтвердить почту'}
        </Button>
      </form>
      <div className="cp-account__inline">
        <Button type="button" disabled={busy} onClick={() => void send()}>
          Отправить код ещё раз
        </Button>
        <Button
          type="button"
          view="flat"
          disabled={busy}
          onClick={() => {
            setChallenge('')
            setError('')
            setResent(false)
          }}
        >
          Изменить адрес
        </Button>
      </div>
    </div>
  )
}
