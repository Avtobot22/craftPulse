import { Button, Select, TextInput } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { SubmitEvent } from 'react'

const roles = [
  { value: 'developer', content: 'Разработчик' },
  { value: 'tech_lead', content: 'Технический руководитель' },
  { value: 'project_manager', content: 'Руководитель проекта' },
]
export function InviteMember({ slug }: { slug: string }) {
  const [role, setRole] = useState('developer')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const username = new FormData(event.currentTarget).get('username')
    if (typeof username !== 'string') return
    setBusy(true)
    setError('')
    setLink('')
    try {
      const res = await fetch('/api/v1/member-invitations', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ username, role }),
      })
      if (!res.ok) {
        setError(
          res.status === 409
            ? 'Этот логин уже занят в организации.'
            : res.status === 401
              ? 'Сессия завершилась. Войдите снова.'
              : res.status === 403
                ? 'Недостаточно прав для приглашения участников.'
                : 'Не удалось создать приглашение. Проверьте логин и повторите.',
        )
        return
      }
      const result: unknown = await res.json()
      if (
        !result ||
        typeof result !== 'object' ||
        !('token' in result) ||
        typeof result.token !== 'string'
      )
        throw new Error()
      const url = new URL('/join', location.origin)
      url.search = new URLSearchParams({ org: slug, user: username }).toString()
      url.hash = new URLSearchParams({ token: result.token }).toString()
      setLink(url.toString())
    } catch {
      setError('Не удалось получить ссылку. Повторите создание приглашения.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="cp-surface cp-invitation">
      <summary>Пригласить коллегу</summary>
      <form
        className="cp-account-fields"
        onSubmit={(event) => {
          void submit(event)
        }}
      >
        <p>
          Выберите логин и роль для коллеги. По ссылке коллега войдёт в учётную
          запись и примет приглашение. Ссылка действует 48 часов и используется
          один раз. Новая ссылка для того же логина заменяет прежнюю.
        </p>
        <label>
          Логин коллеги
          <TextInput
            name="username"
            size="l"
            autoComplete="off"
            controlProps={{
              required: true,
              pattern: '[a-z0-9][a-z0-9._\\-]{1,63}',
              maxLength: 64,
            }}
          />
        </label>
        <label>
          Роль в организации
          <Select
            aria-label="Роль в организации"
            value={[role]}
            onUpdate={(items) => {
              setRole(items[0] ?? 'developer')
            }}
            options={roles}
          />
        </label>
        <Button view="action" type="submit" loading={busy}>
          Создать ссылку приглашения
        </Button>
        {error && <p role="alert">{error}</p>}
        {link && (
          <>
            <label>
              Ссылка для коллеги
              <TextInput value={link} readOnly type="password" />
            </label>
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(link).catch(() => {
                  setError('Выделите ссылку в поле и скопируйте вручную.')
                })
              }
            >
              Скопировать ссылку
            </Button>
            <p role="status">Передайте ссылку коллеге лично.</p>
          </>
        )}
      </form>
    </details>
  )
}
