import { Button } from '@gravity-ui/uikit'
import { useEffect, useRef, useState } from 'react'
import type { CurrentUser } from '@/shared/auth'
import { SingleSelect } from '@/shared/ui'
import { readPresets } from '../model/filter-presets'
import type { FilterPage, FilterPreset } from '../model/filter-presets'
import { SavePresetDialog } from './save-preset-dialog'
import './filter-presets.css'

interface FilterPresetsProps {
  current: CurrentUser
  page: FilterPage
  teamId: string
  projectId?: string
  search: URLSearchParams
  capture: URLSearchParams | string
  validate: (
    filters: URLSearchParams,
    signal: AbortSignal,
  ) => string | undefined | Promise<string | undefined>
  onApply: (filters: URLSearchParams) => void
}

export function FilterPresets(props: FilterPresetsProps) {
  const { current, page, teamId, projectId } = props
  if (
    !current.actions.includes(page === 'tasks' ? 'tasks.read' : 'findings.read')
  )
    return null
  return (
    <PresetControls
      key={JSON.stringify([
        current.user.id,
        current.organization.id,
        page,
        teamId,
        projectId,
      ])}
      {...props}
    />
  )
}

function PresetControls({
  current,
  page,
  teamId,
  projectId = '',
  search,
  capture,
  validate,
  onApply,
}: FilterPresetsProps) {
  const key = 'craftpulse.filter-presets.v1.' + current.user.id
  const organizationId = current.organization.id
  const [presets, setPresets] = useState(() => {
    try {
      return readPresets(key)
    } catch {
      return []
    }
  })
  const [selection, setSelection] = useState('')
  const [draft, setDraft] = useState<string>()
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()
  const [applying, setApplying] = useState(false)
  const request = useRef<AbortController | null>(null)
  const relevant = presets.filter(
    (entry) => entry.page === page && entry.organizationId === organizationId,
  )
  const otherOrganization = presets.some(
    (entry) => entry.page === page && entry.organizationId !== organizationId,
  )
  const selected = relevant.find(({ name }) => name === selection)

  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return
      try {
        setPresets(readPresets(key))
      } catch {
        setMessage({ text: 'Не удалось прочитать личные наборы.', error: true })
      }
    }
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
    }
  }, [key])

  useEffect(
    () => () => {
      request.current?.abort()
    },
    [search, current],
  )

  function reportError(text: string) {
    setMessage({ error: true, text })
  }

  function store(next: FilterPreset[]) {
    localStorage.setItem(key, JSON.stringify(next))
    setPresets(next)
  }

  function save(rawName: string) {
    const name = rawName.trim()
    if (draft === undefined) return
    if (!name || name.length > 100) {
      reportError('Укажите название набора длиной до 100 символов.')
      return
    }
    try {
      const latest = readPresets(key)
      if (
        latest.some(
          (item) =>
            item.organizationId === organizationId &&
            item.page === page &&
            item.name === name,
        )
      ) {
        reportError('На этой странице уже есть набор с таким названием.')
        return
      }
      store([
        ...latest,
        { name, organizationId, page, teamId, projectId, filters: draft },
      ])
      setSelection(name)
      setDraft(undefined)
      setMessage({ text: 'Набор сохранён в этом браузере.' })
    } catch {
      reportError('Не удалось записать набор в хранилище браузера.')
    }
  }

  async function apply() {
    if (!selected || request.current) return
    if (
      (selected.teamId &&
        !current.areas.teams.some(({ id }) => id === selected.teamId)) ||
      (selected.projectId &&
        !current.areas.projects.some(({ id }) => id === selected.projectId))
    ) {
      reportError('Команда или проект набора больше недоступны.')
      return
    }
    if (selected.teamId !== teamId || selected.projectId !== projectId) {
      reportError(
        'Этот набор сохранён для другой области. Выберите его команду и проект.',
      )
      return
    }

    const controller = new AbortController()
    request.current = controller
    setApplying(true)
    setMessage(undefined)
    try {
      const filters = new URLSearchParams(selected.filters)
      const error = await validate(filters, controller.signal)
      if (controller.signal.aborted) return
      if (error) {
        reportError(error)
        return
      }
      onApply(filters)
      setMessage({ text: 'Набор применён.' })
    } catch {
      if (!controller.signal.aborted)
        reportError('Не удалось проверить фильтры. Повторите попытку.')
    } finally {
      request.current = null
      setApplying(false)
    }
  }

  function remove() {
    if (!selected) return
    try {
      const latest = readPresets(key)
      store(
        latest.filter(
          (item) =>
            item.organizationId !== organizationId ||
            item.page !== page ||
            item.name !== selected.name,
        ),
      )
      setSelection('')
      setMessage({ text: 'Набор удалён.' })
    } catch {
      reportError('Не удалось удалить набор из хранилища браузера.')
    }
  }

  return (
    <div
      className="cp-filter-presets"
      role="group"
      aria-label="Личные наборы фильтров"
    >
      {relevant.length > 0 && (
        <>
          <SingleSelect
            aria-label="Личный набор фильтров"
            size="m"
            width="auto"
            value={selected?.name ?? ''}
            disabled={applying}
            options={[
              { value: '', content: 'Выберите набор' },
              ...relevant.map(({ name }) => ({ value: name, content: name })),
            ]}
            onValueChange={(value) => {
              setSelection(value)
              setMessage(undefined)
            }}
          />
          <Button
            size="m"
            view="outlined"
            disabled={!selected || applying}
            loading={applying}
            onClick={() => void apply()}
          >
            Применить набор
          </Button>
          <Button
            size="m"
            view="flat-secondary"
            disabled={!selected || applying}
            onClick={remove}
          >
            Удалить набор
          </Button>
        </>
      )}
      <Button
        size="m"
        view="outlined"
        disabled={applying}
        onClick={() => {
          setMessage(undefined)
          if (typeof capture === 'string') reportError(capture)
          else setDraft(capture.toString())
        }}
      >
        Сохранить набор
      </Button>
      {otherOrganization && (
        <p className="cp-filter-presets__message">
          Наборы другой организации здесь недоступны.
        </p>
      )}
      {draft === undefined && message && (
        <p
          className="cp-filter-presets__message"
          role={message.error ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}
      {draft !== undefined && (
        <SavePresetDialog
          error={message?.text}
          onCancel={() => {
            setDraft(undefined)
            setMessage(undefined)
          }}
          onSave={save}
        />
      )}
    </div>
  )
}
