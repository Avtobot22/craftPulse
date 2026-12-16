import { Button } from '@gravity-ui/uikit'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { affectedReports, expiryWarning } from '@/entities/connection'
import {
  ApiError,
  getConnection,
  readConnection,
  type ApiClient,
  type readConnectionById,
} from '@/shared/api'
import { CalendarField, StatusTime, SectionTitle } from '@/shared/ui'

type Resource = Awaited<ReturnType<typeof readConnectionById>>

export function CredentialValidity({
  api,
  resource,
  collected,
  refresh,
  status,
}: {
  api: ApiClient
  resource: Resource
  collected: string[]
  refresh: () => Promise<void>
  status: string | undefined
}) {
  const { data, etag } = resource
  const [expires, setExpires] = useState(
    data.credential_expires_at?.slice(0, 16) ?? '',
  )
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: async () => {
      if (!etag) throw new Error('Нет версии подключения')
      return api.updateConnection(
        data.id,
        {
          credential_validity: {
            expires_at: expires ? new Date(expires + 'Z').toISOString() : null,
          },
        },
        readConnection,
        etag,
        new AbortController().signal,
      )
    },
    onSuccess: async (saved) => {
      const key = getConnection(api, data.id).queryKey
      await client.cancelQueries({ queryKey: key, exact: true })
      client.setQueryData(key, saved)
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: ['connections', 'list'] }),
      ])
    },
  })
  const reports = affectedReports(data, collected)
  const [now] = useState(Date.now)
  const warning = expiryWarning(data.credential_expires_at, now)
  const inactive = status === 'access_lost' || data.sync_paused
  return (
    <section aria-label="Свежесть отчётов">
      <SectionTitle>Какие отчёты зависят от подключения</SectionTitle>
      {warning && <p role="status">{warning}</p>}
      {data.credential_expires_at && (
        <p>
          Срок, указанный администратором:{' '}
          <StatusTime value={data.credential_expires_at} />.
        </p>
      )}
      {reports.length > 0 ? (
        <>
          <p>
            {inactive
              ? 'Сбор приостановлен. Проверьте дату последнего обновления этих данных.'
              : 'При потере доступа перестанут поступать новые данные этого источника для следующих отчётов.'}
          </p>
          <ul>
            {reports.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          Пока нет областей или видов сбора, по которым можно определить
          зависимые отчёты.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <CalendarField
          label="Срок действия ключа"
          kind="datetime"
          value={expires}
          onUpdate={(nextValue) => {
            setExpires(nextValue)
            save.reset()
          }}
        />
        <Button
          view="normal"
          size="m"
          type="submit"
          disabled={
            !etag ||
            save.isPending ||
            expires === (data.credential_expires_at?.slice(0, 16) ?? '')
          }
        >
          Сохранить срок
        </Button>
        {save.isError && (
          <p role="alert">
            {save.error instanceof ApiError &&
            save.error.problem?.status === 412
              ? 'Подключение уже изменено. Обновите страницу перед повтором.'
              : 'Не удалось сохранить срок. Обновите подключение и повторите.'}
          </p>
        )}
        {save.isSuccess && <p role="status">Срок сохранён.</p>}
      </form>
    </section>
  )
}
