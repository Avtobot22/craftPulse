import { Button, Flex, Text, TextInput } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import type { SubmitEvent } from 'react'

interface Props {
  providerName?: string
  linked: boolean
  pending: boolean
  disabled: boolean
  error: string | undefined
  authorize: (credentials: { login: string; token: string }) => void
}

export function JenkinsAuthorizationForm({
  providerName = 'Jenkins',
  linked,
  pending,
  disabled,
  error,
  authorize,
}: Props) {
  const loginId = useId()
  const tokenId = useId()
  const [token, setToken] = useState('')

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const login = new FormData(event.currentTarget).get('login')
    if (typeof login !== 'string') return
    setToken('')
    authorize({ login, token })
  }

  return (
    <form onSubmit={submit}>
      <Flex direction="column" gap="spacing-2">
        <label htmlFor={loginId}>Имя пользователя {providerName}</label>
        <TextInput
          id={loginId}
          name="login"
          autoComplete="off"
          disabled={disabled}
          controlProps={{ required: true, maxLength: 255 }}
        />
        <label htmlFor={tokenId}>Личный API-токен {providerName}</label>
        <TextInput
          id={tokenId}
          type="password"
          value={token}
          onUpdate={setToken}
          autoComplete="new-password"
          disabled={disabled}
          controlProps={{ required: true, maxLength: 4096 }}
        />
        {error && <Text role="alert">{error}</Text>}
        <Button
          type="submit"
          view="outlined"
          loading={pending}
          disabled={disabled}
        >
          {linked ? 'Заменить токен' : 'Сохранить токен'}
        </Button>
      </Flex>
    </form>
  )
}
