import { Button, Dialog, Select, TextInput } from '@gravity-ui/uikit'
import { useId, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'

const roles = [
  { value: 'developer', content: 'Разработчик' },
  { value: 'tech_lead', content: 'Технический руководитель' },
  { value: 'project_manager', content: 'Руководитель проекта' },
]
export function InviteMember({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const usernameRef = useRef<HTMLInputElement>(null)
  const sending = useRef(false)
  const [role, setRole] = useState('developer')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const username = new FormData(event.currentTarget).get('username')
    if (typeof username !== 'string') return
    sending.current = true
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
      sending.current = false
      setBusy(false)
    }
  }
  function dismiss() {
    if (sending.current) return
    setOpen(false)
    setRole('developer')
    setLink('')
    setError('')
  }

  return (
    <>
      <Button
        view="normal"
        size="xl"
        onClick={() => {
          setOpen(true)
        }}
      >
        Пригласить коллегу
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) dismiss()
        }}
        aria-labelledby={titleId}
        initialFocus={usernameRef}
        maxWidth="s"
        fullWidth
        hasCloseButton={!busy}
        disableOutsideClick
        disableEscapeKeyDown={busy}
      >
        <Dialog.Header id={titleId} caption="Пригласить коллегу" />
        <Dialog.Body>
          <form
            className="cp-invitation"
            onSubmit={(event) => {
              void submit(event)
            }}
          >
            {link ? (
              <>
                <p role="status">
                  Приглашение готово. Передайте ссылку коллеге лично.
                </p>
                <label>
                  Ссылка для коллеги
                  <TextInput value={link} readOnly type="password" />
                </label>
              </>
            ) : (
              <>
                <p>
                  Ссылка действует 48 часов и используется один раз. Новая
                  ссылка для того же логина заменяет прежнюю.
                </p>
                <label>
                  Логин коллеги
                  <TextInput
                    controlRef={usernameRef}
                    name="username"
                    size="l"
                    disabled={busy}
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
                    disabled={busy}
                  />
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="cp-invitation__actions">
              {link ? (
                <Button
                  type="button"
                  view="normal"
                  onClick={() =>
                    void navigator.clipboard.writeText(link).catch(() => {
                      setError('Выделите ссылку в поле и скопируйте вручную.')
                    })
                  }
                >
                  Скопировать ссылку
                </Button>
              ) : (
                <Button view="normal" type="submit" loading={busy}>
                  Создать ссылку приглашения
                </Button>
              )}
              <Button type="button" disabled={busy} onClick={dismiss}>
                {link ? 'Готово' : 'Отмена'}
              </Button>
            </div>
          </form>
        </Dialog.Body>
      </Dialog>
    </>
  )
}
