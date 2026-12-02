import { Button } from '@gravity-ui/uikit'
import { useState, type SubmitEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import {
  getComponentOverview,
  listBaselines,
  type ApiClient,
} from '@/shared/api'
import type { FindingListParams } from '@/shared/api'
import { technicalLabels } from '@/shared/config'
import { findingSorts } from '../model/finding-search'

const filters = [
  { name: 'finding_kind', label: 'Вид', options: technicalLabels.findingKind },
  { name: 'state', label: 'Состояние', options: technicalLabels.findingState },
  {
    name: 'severity',
    label: 'Серьёзность craftPulse',
    options: technicalLabels.severity,
  },
  { name: 'sort', label: 'Сортировка', options: findingSorts },
] as const

export function FindingFilters({
  params,
  api,
  apply,
}: {
  api: ApiClient
  params: FindingListParams
  apply: (values: URLSearchParams) => void
}) {
  const current = useOutletContext<CurrentUser>()
  const [project, setProject] = useState(params.project_id ?? '')
  const [component, setComponent] = useState(params.component_id ?? '')
  const catalog = useQuery({
    ...listBaselines(api, project),
    enabled: !!project && current.actions.includes('ci.read'),
  })
  const choices = catalog.isError ? [] : (catalog.data?.components ?? [])
  const services = new Map(current.areas.services.map((s) => [s.id, s.name]))
  const selected = useQuery({
    ...getComponentOverview(api, params.component_id ?? ''),
    enabled:
      !!params.component_id &&
      component === params.component_id &&
      !choices.some((c) => c.id === component),
  })
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value) next.set(key, value)
    }
    apply(next)
  }

  return (
    <form
      className="cp-filter-panel cp-findings__filters"
      aria-label="Фильтры находок"
      onSubmit={submit}
    >
      {filters.map(({ name, label, options }) => (
        <label key={name}>
          {label}
          <select
            name={name}
            defaultValue={params[name] ?? (name === 'sort' ? '-severity' : '')}
          >
            {name !== 'sort' && (
              <option value="">
                {name === 'state' && params.open_only
                  ? 'Открытые и впервые замеченные'
                  : 'Все'}
              </option>
            )}
            {Object.entries(options).map(([code, title]) => (
              <option key={code} value={code}>
                {title}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label>
        Проект
        <select
          name="project_id"
          value={project}
          onChange={(event) => {
            setProject(event.target.value)
            setComponent('')
          }}
        >
          <option value="">Все доступные проекты</option>
          {current.areas.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Сервис
        <select name="service_id" defaultValue={params.service_id ?? ''}>
          <option value="">Все доступные сервисы</option>
          {current.areas.services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Компонент
        <select
          name="component_id"
          value={component}
          onChange={(event) => {
            setComponent(event.target.value)
          }}
        >
          <option value="">
            {project ? 'Все компоненты проекта' : 'Все компоненты'}
          </option>
          {component && !choices.some((c) => c.id === component) && (
            <option value={component}>
              {selected.data?.component.path_prefix ?? 'Выбранный компонент'}
            </option>
          )}
          {choices.map((c) => (
            <option value={c.id} key={c.id}>
              {[
                c.path_prefix || 'Корень репозитория',
                services.get(c.service_id),
              ]
                .filter(Boolean)
                .join(' · ')}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" size="xl" view="action">
        Применить
      </Button>
    </form>
  )
}
