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
import { SingleSelect } from '@/shared/ui'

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
    refetchOnMount: 'always',
  })
  const choices =
    catalog.isSuccess && catalog.isFetchedAfterMount
      ? (catalog.data.components ?? [])
      : []
  const services = new Map(current.areas.services.map((s) => [s.id, s.name]))
  const selected = useQuery({
    ...getComponentOverview(api, params.component_id ?? ''),
    refetchOnMount: 'always',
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
          <SingleSelect
            name={name}
            defaultValue={params[name] ?? (name === 'sort' ? '-severity' : '')}
            options={[
              ...(name !== 'sort'
                ? [
                    {
                      value: '',
                      content:
                        name === 'state' && params.open_only
                          ? 'Открытые и впервые замеченные'
                          : 'Все',
                    },
                  ]
                : []),
              ...Object.entries(options).map(([code, title]) => ({
                value: code,
                content: title,
              })),
            ]}
          />
        </label>
      ))}
      <label>
        Проект
        <SingleSelect
          name="project_id"
          value={project}
          onValueChange={(value) => {
            setProject(value)
            setComponent('')
          }}
          options={[
            { value: '', content: 'Все доступные проекты' },
            ...current.areas.projects.map((p) => ({
              value: p.id,
              content: p.name,
            })),
          ]}
        />
      </label>
      <label>
        Сервис
        <SingleSelect
          name="service_id"
          defaultValue={params.service_id ?? ''}
          options={[
            { value: '', content: 'Все доступные сервисы' },
            ...current.areas.services.map((s) => ({
              value: s.id,
              content: s.name,
            })),
          ]}
        />
      </label>
      <label>
        Компонент
        <SingleSelect
          name="component_id"
          value={component}
          onValueChange={(value) => {
            setComponent(value)
          }}
          options={[
            {
              value: '',
              content: project ? 'Все компоненты проекта' : 'Все компоненты',
            },
            ...(component && !choices.some((c) => c.id === component)
              ? [
                  {
                    value: component,
                    content:
                      (selected.isSuccess &&
                      selected.isFetchedAfterMount &&
                      selected.data.component.id === component
                        ? selected.data.component.path_prefix ||
                          'Весь репозиторий'
                        : undefined) ?? 'Выбранный компонент',
                  },
                ]
              : []),
            ...choices.map((c) => ({
              value: c.id,
              content: [
                c.path_prefix || 'Корень репозитория',
                services.get(c.service_id),
              ]
                .filter(Boolean)
                .join(', '),
            })),
          ]}
        />
      </label>
      <Button type="submit" size="xl" view="action">
        Применить
      </Button>
    </form>
  )
}
