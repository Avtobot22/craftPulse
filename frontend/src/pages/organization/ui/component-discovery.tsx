import { Button, Dialog } from '@gravity-ui/uikit'
import { useState } from 'react'
import { ApiError } from '@/shared/api'
import type { ApiClient, ApiResponse } from '@/shared/api'
import { discoverComponents } from '../api/structure'
import type { Structure } from '../api/structure'
import type { Catalog } from './link-tables'

export function ComponentDiscovery({
  api,
  snapshot,
  areas,
  dirty,
  accept,
}: {
  api: ApiClient
  snapshot: ApiResponse<Structure>
  areas: Catalog['areas']
  dirty: boolean
  accept: (result: ApiResponse<Structure>) => void
}) {
  const [open, setOpen] = useState(false)
  const [service, setService] = useState('')
  const [repository, setRepository] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const services = snapshot.data.services.filter((s) => s.status === 'active')
  const linked = new Set(snapshot.data.project_areas.map((l) => l.area_id))
  const repositories = areas.filter(
    (a) => a.componentManifestDiscovery && linked.has(a.id),
  )
  if (!services.length || !repositories.length) return null
  async function submit() {
    if (!service || !repository || !snapshot.etag || pending) return
    setPending(true)
    setError('')
    try {
      const next = await discoverComponents(
        api,
        service,
        repository,
        snapshot.etag,
      )
      const before = new Set(snapshot.data.components.map((c) => c.id))
      const count = next.data.components.filter(
        (c) => !before.has(c.id) && c.status === 'proposed',
      ).length
      accept(next)
      setNotice(
        count
          ? 'Новых предложений: ' +
              String(count) +
              '. Подтвердите или отклоните каждый путь.'
          : 'Новых предложений нет.',
      )
      setOpen(false)
    } catch (e) {
      setError(
        e instanceof ApiError && e.kind === 'version-conflict'
          ? 'Структура изменилась. Обновите страницу и повторите поиск.'
          : 'Не удалось получить предложения. Проверьте подключение и повторите поиск.',
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <div>
      <Button
        type="button"
        disabled={dirty}
        onClick={() => {
          setOpen(true)
          setNotice('')
          setError('')
        }}
      >
        Найти предложения
      </Button>
      {dirty && <p>Сохраните изменения структуры, чтобы начать поиск.</p>}
      {notice && <p role="status">{notice}</p>}
      <Dialog
        open={open}
        aria-label="Поиск манифестов сборки"
        onOpenChange={(next) => {
          if (!pending) setOpen(next)
        }}
      >
        <Dialog.Header caption="Поиск манифестов сборки" />
        <Dialog.Body>
          <p>
            Выберите сервис и связанный с проектом Git-репозиторий. Поиск
            проверит Go-модули в основной ветке.
          </p>
          <label className="cp-org__field">
            Сервис для предложений
            <select
              value={service}
              disabled={pending}
              onChange={(e) => {
                setService(e.target.value)
              }}
            >
              <option value="">Выберите сервис</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="cp-org__field">
            Репозиторий для предложений
            <select
              value={repository}
              disabled={pending}
              onChange={(e) => {
                setRepository(e.target.value)
              }}
            >
              <option value="">Выберите репозиторий</option>
              {repositories.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
        </Dialog.Body>
        <Dialog.Footer>
          <Button
            type="button"
            disabled={pending}
            onClick={() => {
              setOpen(false)
            }}
          >
            Отмена
          </Button>
          <Button
            type="button"
            view="action"
            disabled={!service || !repository || !snapshot.etag}
            loading={pending}
            onClick={() => {
              void submit()
            }}
          >
            Искать манифесты
          </Button>
        </Dialog.Footer>
      </Dialog>
    </div>
  )
}
