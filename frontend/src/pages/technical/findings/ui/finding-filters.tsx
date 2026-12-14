import { useState, type ReactNode } from 'react'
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
import { FilterPanel, FilterRow, SingleSelect } from '@/shared/ui'

const filters = [
  { name: 'finding_kind', label: 'Вид', options: technicalLabels.findingKind },
  { name: 'state', label: 'Состояние', options: technicalLabels.findingState },
  {
    name: 'severity',
    label: 'Серьёзность craftPulse',
    options: technicalLabels.severity,
  },
] as const

export function FindingFilters({
  params,
  api,
  apply,
  reset,
  context,
  history,
}: {
  reset: () => void
  context: ReactNode
  history: ReactNode
  api: ApiClient
  params: FindingListParams
  apply: (values: URLSearchParams) => void
}) {
  const current = useOutletContext<CurrentUser>()
  const project = params.project_id ?? ''
  const [expanded, setExpanded] = useState(false)
  const [sort, setSort] = useState<string>(params.sort ?? '-severity')
  const sortOptions = Object.entries(findingSorts).map(([value, content]) => ({
    value,
    content,
  }))
  const sortLabel =
    sortOptions.find((option) => option.value === sort)?.content ?? sort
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
  function submit(fields: FormData) {
    const next = new URLSearchParams()
    for (const [key, value] of fields) {
      if (typeof value === 'string' && value) next.set(key, value)
    }
    apply(next)
  }

  return (
    <FilterPanel
      label="Фильтры находок"
      onApply={submit}
      onReset={reset}
      summary={context}
      additional={{
        expanded,
        onToggle: () => {
          setExpanded(!expanded)
        },
        badges: [
          'Сортировка: ' + sortLabel,
          ...(history
            ? [
                'Период истории: ' +
                  (params.history_days
                    ? String(params.history_days) + ' дн.'
                    : 'Не выбран'),
              ]
            : []),
        ],
        fields: (
          <FilterRow>
            <label className="cp-findings__sort">
              Сортировка
              <SingleSelect
                name="sort"
                value={sort}
                onValueChange={setSort}
                options={sortOptions}
              />
            </label>
            {history}
          </FilterRow>
        ),
      }}
    >
      <FilterRow>
        {filters.map(({ name, label, options }) => (
          <label
            key={name}
            className={
              name === 'severity'
                ? 'cp-findings__severity'
                : 'cp-findings__choice'
            }
          >
            {label}
            <SingleSelect
              name={name}
              defaultValue={params[name] ?? ''}
              options={[
                {
                  value: '',
                  content:
                    name === 'state' && params.open_only
                      ? 'Открытые и впервые замеченные'
                      : 'Все',
                },
                ...Object.entries(options).map(([code, title]) => ({
                  value: code,
                  content: title,
                })),
              ]}
            />
          </label>
        ))}
        <label className="cp-findings__component">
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
      </FilterRow>
    </FilterPanel>
  )
}
